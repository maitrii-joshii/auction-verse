# Problem Statement — AuctionVerse: AI-Powered Live Auction House

> **Sources:** `Auction-Verse.txt` (assignment summary email) and `Wildcard Generalist Engineer Assessment - AI-Powered Live Auction House.pdf` (BuildableLabs – Wildcard Generalist Engineer brief). Where the two sources differ, both are noted in [Section 10](#10-source-discrepancies--open-points).

---

## 1. Background

This project is a take-home engineering assessment from **BuildableLabs** for the **Wildcard Generalist Engineer** role. The candidate is asked to build an **AI-Powered Live Auction House**: a live auction platform where:

- **Sellers** list items with AI assistance,
- **Bidders** compete in real time across multiple simultaneous live auctions, and
- **AI** provides live auction commentary and watches for fraudulent bidding.

| Constraint       | Detail                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time limit       | 6 hours from the confirmed start time                                                                                                                   |
| Tooling          | Free, open-source, or free-tier tools only. No paid API keys or services.                                                                                |
| Required phases  | Phase 1 (Live Bidding) and Phase 2 (AI)                                                                                                                  |
| Bonus phase      | Phase 3 (Payments + Automation)                                                                                                                          |
| Evaluation focus | Submission is reviewed, followed by a questionnaire; shortlisted candidates get a technical interview on the submission, decisions, and thought process. |

### Example free tools suggested by the brief

| Need                               | Suggested options                       |
| ---------------------------------- | --------------------------------------- |
| AI (including image understanding) | Gemini or Groq free tier, or Ollama     |
| Payments                           | Stripe test mode                        |
| Automation                         | Self-hosted n8n (Docker) or a job queue |
| Email notifications                | Mailpit or a free email tier            |
| Load testing                       | k6 or a custom script                   |

---

## 2. Problem Statement

Live online auctions are difficult to build correctly because many bidders act concurrently on the same item under strict time pressure. The system must:

1. **Guarantee correctness under concurrency** — when hundreds of bids arrive at once, across more than one server instance, no bid may be lost, the bid order and winner must be decided by the server, and the final price must be correct.
2. **Keep time consistent for everyone** — every bidder must see the same countdown even if their device clock is wrong, and late "sniping" bids must be handled fairly.
3. **Reduce seller effort** — creating a good listing (title, description, category, starting price) should be assisted by AI working from item photos and comparable sold items.
4. **Keep participants informed without misinformation** — an AI auctioneer should narrate the auction in real time, but must never announce a wrong price or a bid that did not happen.
5. **Protect auction integrity** — shill bidding and other suspicious bidding patterns must be detected and surfaced to an admin, with measurable detection and false-alarm rates.
6. **(Bonus) Close the loop after the auction** — collect payment from the winner, fall back to the next-highest bidder if payment fails, and automate post-auction communication.

The deliverable must be **easy to verify by a single person on a laptop**, with reproducible commands for every claimed feature.

---

## 3. Objectives

| #   | Objective                                                                                                                                                         | Phase |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| O1  | Run multiple real-time auctions concurrently with server-authoritative bid ordering and winner selection.                                                         | 1     |
| O2  | Implement correct auction mechanics: price-range-based bid increments, automatic max (proxy) bidding, reserve prices, and capped anti-sniping extensions.         | 1     |
| O3  | Ensure countdowns match for all bidders regardless of client clock skew.                                                                                          | 1     |
| O4  | Prove correctness under load: 200 simulated bidders on one auction across 2 server instances, with no lost bids, exactly one winner, and the correct final price. | 1     |
| O5  | Provide an AI listing assistant that drafts listings from photos and suggests a price from a seeded dataset of sold items.                                        | 2     |
| O6  | Provide an AI auctioneer that only announces verified prices and real bidding events.                                                                             | 2     |
| O7  | Detect shill bidding / suspicious patterns and report caught vs. false-alarm counts on simulated auctions with planted shill bidders.                             | 2     |
| O8  | _(Bonus)_ Charge the winner via Stripe test mode and fall back to the next-highest bidder on payment failure.                                                     | 3     |
| O9  | _(Bonus)_ Automate winner notification, invoice, seller payout summary, and relisting suggestions for unsold items.                                               | 3     |
| O10 | Make every feature testable on a laptop with one-command startup and self-verifying test commands.                                                                | All   |

---

## 4. Scope

### 4.1 In Scope (Required)

- Seller, Bidder, and Admin interfaces (web or mobile).
- Real-time bidding backend running as **2 server instances behind a load balancer**.
- Phase 1 — Live Bidding (all items in [Section 5.4](#54-phase-1--live-bidding-required)).
- Phase 2 — AI (all items in [Section 5.5](#55-phase-2--ai-required)).
- Testability tooling and documentation ([Section 6](#6-testability-requirements) and [Section 7](#7-deliverables)).

### 4.2 In Scope (Bonus)

- Phase 3 — Payments + Automation ([Section 5.6](#56-phase-3--payments--automation-bonus)).

### 4.3 Out of Scope / Prohibited

- Any paid API keys, paid services, or non-free tiers.
- Real (non-test-mode) payment processing.

---

## 5. Key Requirements

### 5.1 Seller (Web or Mobile)

- Upload item photos; AI drafts the **title, description, category, and suggested starting price**.
- Review and edit the AI draft before publishing.
- Schedule an auction.
- See live bids and the final result.
- Manage listings.

### 5.2 Bidder (Web or Mobile)

- Browse upcoming and live auctions.
- Join an auction room and place bids.
- Set a maximum bid and let the system bid on their behalf.
- See the countdown, current price, and bid history live.

### 5.3 Admin

- Review fraud alerts, **with explanations**.
- Cancel bids.
- Suspend accounts.

### 5.4 Phase 1 — Live Bidding (Required)

| ID   | Requirement                                                                                                                        |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------- |
| P1-1 | Multiple auctions live at the same time.                                                                                           |
| P1-2 | Bid increments based on price ranges.                                                                                              |
| P1-3 | Automatic maximum bidding; two competing max bids must resolve correctly.                                                          |
| P1-4 | Anti-sniping: a bid placed in the final 30 seconds extends the auction, subject to a defined cap.                                  |
| P1-5 | Reserve price: the item does not sell if the reserve is not met.                                                                   |
| P1-6 | Countdown matches for all bidders, even when device clocks are wrong.                                                              |
| P1-7 | Server decides bid order and the winner.                                                                                           |
| P1-8 | Backend runs on 2 server instances at the same time.                                                                               |
| P1-9 | Load test: 200 simulated bidders on one auction across 2 server instances — no lost bids, exactly one winner, correct final price. |

### 5.5 Phase 2 — AI (Required)

| ID   | Requirement                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2-1 | **Listing assistant:** works from item photos to generate listing details (title, description, category) and suggests a starting price based on similar sold items. |
| P2-2 | Seed a custom dataset of sold items to support price suggestions.                                                                                                   |
| P2-3 | **Live auctioneer:** short real-time announcements in each auction room (e.g., "New high bid: $420", "Going once…").                                                |
| P2-4 | The auctioneer must **never** announce a wrong price or a bid that did not happen (announces only verified prices and bidding events).                              |
| P2-5 | **Fraud detection:** flags shill bidding and suspicious bidding patterns.                                                                                           |
| P2-6 | Test fraud detection on simulated auctions with planted shill bidders; report how many were caught and how many false alarms were raised.                           |

### 5.6 Phase 3 — Payments + Automation (Bonus)

| ID   | Requirement                                                          |
| ---- | -------------------------------------------------------------------- |
| P3-1 | Save a card / payment details before bidding using Stripe test mode. |
| P3-2 | Charge the winner when the auction ends.                             |
| P3-3 | If payment fails, offer the item to the next-highest bidder.         |
| P3-4 | Automation: notify the winner.                                       |
| P3-5 | Automation: send the invoice.                                        |
| P3-6 | Automation: send the seller a payout summary.                        |
| P3-7 | Automation: suggest relisting for unsold items.                      |

---

## 6. Testability Requirements

One person must be able to verify every feature on a laptop. The submission must include:

| ID  | Requirement                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| T-1 | **One command** (e.g., `docker compose up`) that starts everything with seed data, including **2 server instances behind a load balancer**. |
| T-2 | **Configurable auction length** (e.g., 2 minutes) so a full auction can be tested quickly.                                                  |
| T-3 | **Bidder bot script** with configurable number of bots, max bids, and timing — including last-second bids.                                  |
| T-4 | **Self-verifying load-test command** that checks bids sent vs. recorded, the winner, and the final price.                                   |
| T-5 | **Client clock-offset dev setting** (e.g., shift a client's clock by 2 minutes) to demonstrate the countdown still matches.                 |
| T-6 | **Fraud-test command** that generates fraud test auctions and prints caught vs. false alarms.                                               |
| T-7 | README steps to reproduce every feature shown in the demo.                                                                                  |

---

## 7. Deliverables

| #   | Deliverable                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------- |
| D1  | GitHub repository with the required top-level directories (see [Section 10](#10-source-discrepancies--open-points)). |
| D2  | Root-level `README.md`: setup instructions, test commands, and **measured results** (load test and fraud detection). |
| D3  | Root-level `DECISIONS.md`: key technical decisions, options/alternatives considered, and trade-offs.                 |
| D4  | Prompt sharing (chat link or document).                                                                              |
| D5  | n8n workflow export (if n8n is used).                                                                                |
| D6  | Demo video, maximum 5 minutes.                                                                                       |

---

## 8. Success Criteria / Intended Outcomes

The project is successful when a reviewer can, on a laptop:

1. Start the full system (2 backend instances + load balancer + seed data) with a single command.
2. Run multiple concurrent auctions end-to-end with a short, configurable duration.
3. Run the load test (200 bidders, 2 instances) and see it self-verify: bids sent = bids recorded, exactly one winner, correct final price.
4. Observe correct proxy bidding, increments, reserve-price behavior, and capped anti-sniping extensions.
5. Shift a client's clock and see the countdown still match other clients.
6. Create a listing from photos with AI-generated details and a dataset-backed price suggestion, then edit and publish it.
7. Watch the AI auctioneer announce only real, correct bid events and prices.
8. Run the fraud-test command and see caught vs. false-alarm counts; review alerts with explanations in the admin UI and cancel bids / suspend accounts.
9. _(Bonus)_ Complete a Stripe test-mode payment flow, including next-highest-bidder fallback, and observe automated post-auction notifications.
10. Reproduce every demoed feature by following the README.

---

## 9. Constraints Summary

- **Time:** 6 hours from confirmed start.
- **Cost:** Free / open-source / free-tier only; no paid keys or services.
- **Architecture:** Server-authoritative bidding; at least 2 concurrently running backend instances behind a load balancer.
- **Anti-sniping window:** final 30 seconds, with a cap on extensions.
- **Load-test scale:** 200 simulated bidders on a single auction.
- **Demo length:** 5 minutes maximum.

---

## 10. Source Discrepancies & Open Points

The following items differ between sources or are left to the implementer by the brief. They should be resolved and documented in `DECISIONS.md` rather than assumed.

| Topic                  | `Auction-Verse.txt`                           | Assessment PDF                                      | Note                                                                            |
| ---------------------- | --------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Repository directories | `/app`, `/automation`                         | `/app`, `/backend`, `/automation`                   | Including all three (`/app`, `/backend`, `/automation`) satisfies both sources. |
| Payment details timing | "Save payment details using Stripe test mode" | "Save a card **before bidding** (Stripe test mode)" | The PDF is more specific: the card is saved before bidding.                     |

**Not specified by either source (implementer's decision):**

- Exact bid-increment price ranges.
- Anti-sniping extension length and cap value.
- Fraud-detection technique and thresholds, and the definition of "suspicious bidding patterns" beyond shill bidding.
- Size and contents of the seeded sold-items dataset.
- Technology stack, real-time transport, data store, and load-balancer choice.
- Web vs. mobile client (either is acceptable).
