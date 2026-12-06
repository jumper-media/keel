// Notifications on iPhone: permission, Apple's device token, and the lane a tapped
// notification was about. And the 4G plan as an App Store subscription: its price, buying it for
// the account the paired computer is signed in to, and restoring it; every purchase is reported
// to oyafactory.com, which reads it back from Apple before it counts. Tauri's app delegate does not pass the device token on, so the
// two delegate methods are added to whatever class is the app's delegate at load.
import ObjectiveC
import StoreKit
import Tauri
import UIKit
import UserNotifications
import WebKit

/// The token or the failure, waited on by `register`.
private var waiting: [Invoke] = []

/// The lane of the notification that was tapped and not yet taken by the page. A tap that
/// launches the app arrives before the page has started listening, so the event alone was lost
/// and the app opened on its home screen; the page takes this once it is ready (`opened`).
private var tapped: [String: String]?

class OyaPlugin: Plugin, UNUserNotificationCenterDelegate {
  static var shared: OyaPlugin?

  override init() {
    super.init()
    OyaPlugin.shared = self
    UNUserNotificationCenter.current().delegate = self
    addTokenMethods()
    // Renewals, purchases finished after the app was closed, and ones approved later (Ask to
    // Buy) arrive here: each is reported and finished, or StoreKit offers it again forever.
    Task.detached {
      for await update in Transaction.updates {
        if case .verified(let transaction) = update {
          _ = await OyaPlugin.report(transaction.id)
          await transaction.finish()
        }
      }
    }
  }

  /// Where a purchase is reported: oyafactory.com reads it back from Apple, so this proves nothing
  /// by itself and needs no credential.
  private static let claimURL = URL(string: "https://oyafactory.com/api/apple/claim")!

  /// Tell oyafactory.com about a transaction. True when it recorded it on an account.
  static func report(_ id: UInt64) async -> Bool {
    var request = URLRequest(url: claimURL, timeoutInterval: 15)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = try? JSONSerialization.data(withJSONObject: ["transactionId": String(id)])
    guard let (data, response) = try? await URLSession.shared.data(for: request),
      (response as? HTTPURLResponse)?.statusCode == 200,
      let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return false }
    return body["result"] as? String == "recorded"
  }

  /// The plan's price and period as the App Store shows them here: `{id, price, period}`.
  @objc public func product(_ invoke: Invoke) {
    struct Args: Decodable { let id: String }
    guard let args = try? invoke.parseArgs(Args.self) else { return invoke.reject("No product.") }
    Task {
      guard let product = try? await Product.products(for: [args.id]).first else {
        return invoke.reject("The App Store didn't answer.")
      }
      let unit = product.subscription?.subscriptionPeriod.unit
      invoke.resolve(["id": product.id, "price": product.displayPrice, "period": unit == .year ? "year" : "month"])
    }
  }

  /// Buy the plan for the account `account` (its purchase token, from the computer). Answers
  /// `{state}`: `bought` (with `recorded`: whether oyafactory.com took it yet), `cancelled`,
  /// or `pending` (waiting on Ask to Buy or the bank).
  @objc public func purchase(_ invoke: Invoke) {
    struct Args: Decodable { let id: String; let account: String }
    guard let args = try? invoke.parseArgs(Args.self), let token = UUID(uuidString: args.account) else {
      return invoke.reject("No account to buy for.")
    }
    Task {
      do {
        guard let product = try await Product.products(for: [args.id]).first else {
          return invoke.reject("The App Store didn't answer.")
        }
        switch try await product.purchase(options: [.appAccountToken(token)]) {
        case .success(.verified(let transaction)):
          let recorded = await OyaPlugin.report(transaction.id)
          await transaction.finish()
          invoke.resolve(["state": "bought", "recorded": recorded])
        case .success(.unverified):
          invoke.reject("The App Store couldn't confirm the purchase.")
        case .userCancelled:
          invoke.resolve(["state": "cancelled"])
        case .pending:
          invoke.resolve(["state": "pending"])
        @unknown default:
          invoke.reject("The purchase didn't go through.")
        }
      } catch {
        invoke.reject("The purchase didn't go through.")
      }
    }
  }

  /// Ask the App Store for this Apple ID's purchases and report each live one again.
  /// Answers `{found}`: how many were found.
  @objc public func restore(_ invoke: Invoke) {
    Task {
      try? await AppStore.sync()
      var found = 0
      for await entitlement in Transaction.currentEntitlements {
        if case .verified(let transaction) = entitlement {
          found += 1
          _ = await OyaPlugin.report(transaction.id)
        }
      }
      invoke.resolve(["found": found])
    }
  }

  /// Ask to notify, register with Apple, and answer with the token: `{platform, token, sandbox}`.
  @objc public func register(_ invoke: Invoke) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
      guard granted else {
        invoke.reject("Notifications are off.")
        return
      }
      DispatchQueue.main.async {
        // Again here: at load the app may have had no delegate yet, and without these methods
        // Apple's token goes nowhere and this call never answers.
        self.addTokenMethods()
        waiting.append(invoke)
        UIApplication.shared.registerForRemoteNotifications()
      }
    }
  }

  /// Take away every notification about one lane: it was answered, or opened.
  @objc public func clear(_ invoke: Invoke) {
    struct Args: Decodable { let lane: String }
    guard let args = try? invoke.parseArgs(Args.self) else {
      invoke.reject("No lane.")
      return
    }
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { delivered in
      let ids = delivered.filter { ($0.request.content.userInfo["lane"] as? String) == args.lane }
        .map { $0.request.identifier }
      center.removeDeliveredNotifications(withIdentifiers: ids)
      invoke.resolve()
    }
  }

  static func gotToken(_ token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    #if DEBUG
      let sandbox = true
    #else
      let sandbox = false
    #endif
    for invoke in waiting { invoke.resolve(["platform": "ios", "token": hex, "sandbox": sandbox]) }
    waiting.removeAll()
  }

  static func noToken(_ error: Error) {
    for invoke in waiting { invoke.reject(error.localizedDescription) }
    waiting.removeAll()
  }

  /// Shown while the app is open as well, so a waiting card is not missed on another screen.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .sound])
  }

  /// A tap: the page opens that lane.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let info = response.notification.request.content.userInfo
    if let project = info["project"] as? String, let lane = info["lane"] as? String {
      tapped = ["project": project, "lane": lane]
      trigger("opened", data: ["project": project, "lane": lane])
    }
    completionHandler()
  }

  /// The tapped notification's lane, once: `{project, lane}`, or nothing when none is waiting.
  @objc public func opened(_ invoke: Invoke) {
    let taken = tapped
    tapped = nil
    invoke.resolve(taken ?? [:])
  }

  /// Give the app delegate the two methods Apple calls with the device token.
  private var added = false
  private func addTokenMethods() {
    guard !added, let delegate = UIApplication.shared.delegate else { return }
    added = true
    let type: AnyClass = object_getClass(delegate)!
    let got: @convention(block) (AnyObject, UIApplication, Data) -> Void = { _, _, token in OyaPlugin.gotToken(token) }
    let failed: @convention(block) (AnyObject, UIApplication, Error) -> Void = { _, _, error in OyaPlugin.noToken(error) }
    class_addMethod(
      type, #selector(UIApplicationDelegate.application(_:didRegisterForRemoteNotificationsWithDeviceToken:)),
      imp_implementationWithBlock(got), "v@:@@")
    class_addMethod(
      type, #selector(UIApplicationDelegate.application(_:didFailToRegisterForRemoteNotificationsWithError:)),
      imp_implementationWithBlock(failed), "v@:@@")
  }
}

@_cdecl("init_plugin_oya")
public func initPlugin() -> Plugin {
  return OyaPlugin()
}
