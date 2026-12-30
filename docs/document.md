# Video Walkthrough — Step-by-Step Demo Steps

A step-by-step walkthrough for recording the demo video.

## Steps

1. **Open a terminal in VS Code** — use `Terminal → New Terminal`.
2. **Build the stack** — in the terminal run `docker compose up -d --build`.
3. **Log in as Seller 1** in a browser, using the project's localhost login.
4. **Log in as Bidder 3 and Bidder 4** in another browser.
5. **Create a listing and start the auction** from the Seller 1 login.
6. **Verify the auction is running** from a bidder's login.
7. **Place bids from both bidders** — Bidder 3 and Bidder 4.
8. **Place a max bid from Bidder 4.**
9. **The payment fails for Bidder 4.**
10. **The bid goes to Bidder 3.**
11. **Add a card from any bidder.**
12. **Check the mail** using the project's localhost (Mailpit).
13. **Stop the stack** — run `docker compose down` in the terminal.
