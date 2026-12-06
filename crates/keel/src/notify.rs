//! The two moments a paired phone is told about: a card is waiting, and a turn ended.
//!
//! Said as a `notify` event on the daemon's event stream, which the gateway follows for each open
//! project and turns into a push for every paired phone. The lane's id and the title the window
//! gives it, so the notification says which lane — and never a prompt, a path or a command,
//! because a push passes through Oya's relay and Apple's or Google's servers.
//! A card is said from the two places one is asked (`approve::enqueue`, and a runtime's own
//! `request` in `chat.rs`); an ending from the one place every chat turn ends, for every agent,
//! and for a turn typed in a terminal from the watcher that sees it go quiet (`events::Endings`).

/// A card is waiting in `lane`.
pub fn card(lane: Option<&str>, wt: Option<&str>) {
    say("card", lane, wt);
}

/// A turn ended in `lane`, however it ended.
pub fn ended(lane: Option<&str>, wt: Option<&str>) {
    say("ended", lane, wt);
}

fn say(kind: &'static str, lane: Option<&str>, wt: Option<&str>) {
    // A lane is what a phone opens; with none there is nothing to point it at.
    let Some(lane) = lane.filter(|l| !l.is_empty()) else {
        return;
    };
    let mut notice = serde_json::json!({ "kind": kind, "lane": lane });
    if let Some(title) = crate::lanes::title_of(lane) {
        notice["title"] = title.into();
    }
    crate::events::emit("notify", wt, notice);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a phone is told carries the kind and the lane and nothing that was said or run; a
    /// lane the window has not named carries no title.
    #[tokio::test]
    async fn a_notice_carries_ids_only() {
        let mut heard = crate::events::subscribe();
        card(Some("notify-test-lane"), None);
        ended(Some("notify-test-lane"), Some("feature"));
        card(None, None);
        card(Some(""), None);
        let mut seen = Vec::new();
        while let Ok(Ok(event)) =
            tokio::time::timeout(std::time::Duration::from_millis(200), heard.recv()).await
        {
            if event.kind == "notify" && event.data["lane"] == "notify-test-lane" {
                seen.push(event.data.clone());
            }
        }
        assert_eq!(seen.len(), 2, "{seen:?}");
        assert_eq!(
            seen[0],
            serde_json::json!({ "kind": "card", "lane": "notify-test-lane" })
        );
        assert_eq!(
            seen[1],
            serde_json::json!({ "kind": "ended", "lane": "notify-test-lane" })
        );
    }
}
