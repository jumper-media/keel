# Oya Factory for iPhone and Android

The phone app: the phone page (`relay/phone`) made native, so its code ships with the app and is
replaced only by a page signed with the project's key (the relay delivers it but cannot write it), its keys sit in the phone's keychain, it reaches a computer on
Wi-Fi or Tailscale through native code, and it can be told when a lane needs the person.

- `src-tauri/` is the Tauri 2 app (iOS and Android from one project). Its own Cargo workspace,
  like `desktop/src-tauri`.
- The page it shows is `relay/phone`, built into `dist/` by `pnpm build` here.
- **A fix to the page needs no App Store release.** `pnpm run deploy:prod` in `relay/` also
  publishes the page signed (`relay/phone/publish-app.mjs`, key `~/.oya/phone-page.pem`), and the
  app takes it at its next launch if the signature holds, it is newer than the page the app has,
  and it needs no more native code than the app has (`NATIVE` in `src-tauri/src/page.rs`). Raise
  `NATIVE` when the page starts to use a new command or plugin; that change is an App Store
  release (`make ios-release`), and older apps keep the page they have until they update.

    pnpm install
    pnpm tauri ios dev       # an iPhone simulator, needs Xcode and an iOS runtime
    pnpm tauri android dev   # needs the Android SDK and NDK
