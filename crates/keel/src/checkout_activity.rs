//! Shared activity locks let ordinary readers coexist while branch switches reserve the whole tree.
use camino::Utf8Path;
use keel_workspace::Real;
use sha2::{Digest, Sha256};

/// What a checkout reserved by an agent or a git operation says to something that wanted it
/// whole. One sentence in one place, so a caller can recognise it and say its own.
pub const BUSY: &str = "An agent or Git operation is using this checkout. Wait for it to finish or stop its turn before switching.";

/// The same refusal for opening a pull request, which is not a switch: said in the words of
/// what the person was doing.
pub const BUSY_FOR_PR: &str = "An agent is still working in this checkout. Wait for its turn to finish, or stop it, then open the pull request.";

/// `why`, in a pull request's own words when it is the checkout being busy.
pub fn for_pr(why: String) -> String {
    if why == BUSY { BUSY_FOR_PR.into() } else { why }
}

/// Closing the guard releases a cross-daemon reservation even during cancellation or panic.
pub struct Activity(std::fs::File);
impl Drop for Activity {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

/// Agents share this lock; checkout-changing operations require it exclusively for their lifetime.
pub fn hold(root: &Utf8Path, exclusive: bool) -> Result<Activity, String> {
    let real = root.real().map_err(|e| e.to_string())?;
    let name = format!(
        "activity-{:x}.lock",
        Sha256::digest(real.as_str().as_bytes())
    );
    let file = crate::permissions::private_lock(&name)?;
    let result = if exclusive {
        file.try_lock()
    } else {
        file.try_lock_shared()
    };
    result.map_err(|e| match e {
        std::fs::TryLockError::WouldBlock => BUSY.to_string(),
        std::fs::TryLockError::Error(e) => format!("Could not reserve this checkout: {e}"),
    })?;
    Ok(Activity(file))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Opening a pull request is not a switch, so a busy checkout is not said as one; any other
    /// refusal passes through as it was.
    #[test]
    fn a_busy_checkout_is_said_in_a_pull_requests_own_words() {
        assert_eq!(for_pr(BUSY.into()), BUSY_FOR_PR);
        assert!(!BUSY_FOR_PR.contains("switching"));
        assert_eq!(for_pr("offline".into()), "offline");
    }
}
