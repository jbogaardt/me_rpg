# The quest book (Google Sheet)

How the game reaches the owner: a passed quiz and a trade ticket each land as a row in a Google Sheet, sent with the player's PIN. Nothing is texted. The owner sets a quest's status in the sheet and every device sees it without a push.

## Set it up (about ten minutes, once)

1. Make a new Google Sheet (any name). Keep it private: do not share it.
2. **Extensions → Apps Script**. Delete what is there, paste all of `Code.gs` from this folder, and save.
3. In the script editor choose the function **setup** and press **Run**. Approve the permissions it asks for (the sheet, and sending yourself email). The sheet now has **Quests**, **Requests** and **Pins** tabs. On a personal Gmail account the first run shows *"Google hasn't verified this app"*: choose **Advanced → Go to (your project) (unsafe)**; it is your own script asking for your own sheet.
4. In the **Pins** tab, type a PIN beside each player (4 to 8 characters; the column is plain text, so `0421` keeps its zero). Tell each child theirs in person. PINs live only in this sheet and on the child's device: never put them in the repository.
5. **Deploy → New deployment → Web app**. Execute as **Me**; who has access: **Anyone**. Deploy, and copy the web app URL (it ends in `/exec`).
6. Put that URL in `accounts.json` as `"sheet": "https://script.google.com/macros/s/…/exec"` (top level, beside `rules`) and push.

After changing `Code.gs` later: paste the new code, run **setup** again (it adds any new tab and leaves existing rows alone), then **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**, so the same URL serves the new code.

## Using it

- A passed quiz adds a row with Status **done**. It counts at once (XP, level, trophies) on every device: there is nothing to approve, and no email (set `NOTIFY_QUESTS = true` if you want one).
- Each logged quest adds its reward to the player's **quest earnings** in the game. You pay those yourself, however you like; nothing needs marking. Only if a reward is deposited in the real account and you want it shown as cash in the Vault, set **Status** to `paid` and fill **Amount**.
- `rejected` takes a quest back and lets the player take it again.
- A trade ticket (buy, sell, add money, take money out) adds a row to **Requests** with Status **new**. No email is sent (set `NOTIFY = true` in the script if you want one), so look in the tab. Place the real trade, push the matching ledger entry, and set the row to `done` (or `declined`); that status is only for your own tracking.
- Entries in `accounts.json` still work and win if both name the same quest, so nothing is ever counted twice.

## What is and is not protected

The web app's address is in the public page, so anyone can find it. They can read the quest rows (player ids, quest ids, statuses, amounts: no more than the game already shows) and nothing else: never the requests or the PINs. Writing needs a player's PIN, eight wrong tries lock that player for an hour, and a logged quest is worth XP only: money shows in the game only when you mark a row **paid** with an amount. Text from the page is cut to length and stored so the sheet never reads it as a formula.

Two limits to know:

- The lockout is per player, not per visitor: Apps Script does not tell a script the caller's IP address. Someone guessing PINs gets eight tries an hour for each player, and while they are at it that player is locked out too.
- Reading the rows shows the player ids, so keep them to what the game already publishes (first names). Never use anything sensitive as a player id.
