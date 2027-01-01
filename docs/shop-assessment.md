# Shop readiness assessment

Take this to the friend's shop (open on a phone or print it). The answers
decide where the billing server runs — an in-shop PC/mini-PC or a cloud VPS —
and what hardware (if any) to buy. No technical knowledge is needed; observe,
ask the owner/staff, and run a phone speed test.

> Not sure what any answer means? Just write down what you see and bring it
> back — the decision can be made from these notes.

## A. Internet (the biggest local-vs-cloud factor)

- [ ] Provider/type: fibre broadband / cable / only mobile data (Jio, Airtel, BSNL…)?
- [ ] Run a speed test on a phone at the counter: download ____ Mbps, upload ____ Mbps.
      (The app itself uses very little data; even 5 Mbps is plenty.)
- [ ] How often does the internet stop? ____ times/week, usually for ____ minutes/hours.
      Ask the owner and staff — don't rely only on the router lights.
- [ ] Is there 4G/5G coverage for a hotspot backup? Which network is strongest?
- [ ] Router location: is it near the counter? Does it have a free LAN port?
      Is Wi-Fi reachable from the billing device(s)?

**Rule of thumb:** if the internet is down for long stretches on multiple days
each week, or the shop only has unreliable mobile data, run the server **inside
the shop**. If broadband is stable with rare outages, **cloud is viable** (keep a
4G hotspot as a backup either way).

## B. Power

- [ ] How often are power cuts? ____ per day/week, lasting ____.
- [ ] Is there an inverter/generator? Does it power the **router** and the
      billing device, or only lights/fans?
- [ ] Are there spare plug points at the counter for: server/mini-PC, router,
      printer, UPS?
- [ ] Is there a safe, ventilated, dust-free spot for a small computer
      (away from rice dust and water)?

Any regular power cuts mean a **UPS for the server + router** (~₹3,000–7,000).
Cloud hosting does not remove this need: the shop router and billing phone/PC
still need power.

## C. Hardware that already exists

- [ ] **Shop computer/laptop?** Make/model/age: ________________________
      RAM ____ GB, disk type/size ________, Windows version ________.
      Does it stay on, or is it switched off daily? Is it used for other work?
      - Usable as the server if it has **≥ 8 GB RAM, an SSD, and Windows 10/11
        (or can run Linux)**, and can stay powered on.
- [ ] **Billing device(s):** existing PC / Android phone / iPhone / tablet?
      How many billing counters or simultaneous cashiers?
      - The app runs in any modern browser. A laptop/PC with mouse is fastest
        for rice billing; phones work for mobile/occasional billing.
- [ ] **Receipt printer?** Make/model ________; width 58 mm (2") or 80 mm (3");
      connection USB / LAN / Bluetooth.
      - Bills print through the browser, so any printer works; a thermal
        printer is faster/cheaper per bill. Direct ESC/POS cash-drawer control
        is not built yet.
- [ ] **Barcode scanner?** Wired USB scanners act like a keyboard and work
      without integration; not required (SKU search and tapping work too).
- [ ] **Cash drawer?** Present? ________ (usually connects to the printer).
- [ ] **Weighing scale?** Does it send weight to a computer, or does staff
      read the kg and type it? Loose kg is entered manually in the Kg field;
      scale integration is not built.

## D. Staff and billing process

- [ ] How many staff will log in? Owner ____, manager ____, cashier(s) ____.
- [ ] Will billing happen on one fixed device or several devices at once?
- [ ] Are printed receipts mandatory, or do customers accept a phone screen /
      WhatsApp / handwritten bill?
- [ ] Does the shop need GST details on invoices? (GSTIN can be set in Settings.)
- [ ] Total rice varieties/SKUs now and expected: current catalog has 17 SKUs;
      pack sizes (26 kg, 30 kg…) and loose-kg bins.
- [ ] Roughly how many regular credit (udhaar) customers, and are their opening
      balances known?
- [ ] Are supplier/mill payables and daily expenses the next feature after
      go-live? (Roadmap.)

## E. Opening data to collect on paper (regardless of the data decision)

- [ ] Opening stock for every SKU: **sealed bags** and **loose kg** currently in
      the shop.
- [ ] Opening udhaar balance for each credit customer.
- [ ] Confirm which of the current dev bills are practice vs real.
- [ ] Decide owner/manager/cashier usernames and PINs/passwords for go-live.

## Decision guide

**Choose an in-shop server (mini-PC or existing PC) if ANY of these are true:**

- Internet outages are common or billing cannot stop when broadband fails.
- There is no reliable unlimited connection at the shop.
- You prefer a one-time hardware cost over a yearly bill.
- The friend is comfortable keeping a small computer powered on.

Then:

- Suitable existing shop PC → use it (₹0 server hardware) + UPS.
- No suitable PC → N100 mini-PC, 16 GB RAM / 512 GB SSD (~₹17,000–28,000) + UPS.
- You (the developer) maintain it remotely with Tailscale; no monitor needed
  after setup.

**Choose cloud (Mumbai VPS) if ALL of these are true:**

- Broadband and power are reasonably stable (or there is an inverter).
- There is no shop PC to dedicate, and buying one is not wanted.
- Easy remote access and the future website-order bridge matter more than
  offline billing.

Budget roughly ₹12,000–16,000/year for a 2 GB Mumbai VPS (promotional 2-year
plans can be lower upfront but renew higher). Keep a 4G hotspot as failover.

**Either way:** configure automated database backups with an offsite copy
(OneDrive/USB or object storage), and put the router and billing device on
UPS/inverter power.

## Bring back these six answers

1. Internet provider, speed, and outage frequency; best 4G network.
2. Power-cut frequency and inverter coverage.
3. Existing PC model/RAM/age, or "no computer".
4. Billing device(s) and printer model/connection.
5. Number of billing staff and whether printed receipts are mandatory.
6. Whether the ~5 bills in the dev database are practice entries.

With those, the next step is one of: a USB go-live bundle for the shop machine
(including the chosen data reset), or a cloud deployment from this dev PC —
both use the already-tested production compose stack and dump/restore path.
