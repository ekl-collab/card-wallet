# Card Wallet

A phone app (web app) that keeps every store and restaurant QR code and barcode in one place.
Scan with the camera, from a photo or screenshot, or type the number off a physical card.
Tap a card to show the code full screen at the till. Works offline once installed.

## What it understands
- QR, Aztec, Data Matrix, PDF417, EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39, Code 93, Codabar, ITF.
- It redraws each code in the same barcode type it was scanned in, so the shop's scanner reads it.
- It sorts codes into loyalty card, coupon, gift card, menu or order link, link, Wi-Fi, ticket and contact,
  and guesses the shop name from web links. Typed numbers are checked (EAN/UPC check digit).

## Shop accounts, logos and quick open
- Each card can hold the shop's website (Open website button), your email or username, and a password.
- Passwords are encrypted on the phone (AES-256, key made from your passcode with PBKDF2). They are never stored
  as plain text, backups only contain the encrypted version, and they lock again when you leave the app.
  If you forget the passcode, the saved passwords can't be recovered.
- Logos come from the shop's website via Google's and DuckDuckGo's public icon services (only the shop's web address is sent).
  If no logo is found, the card shows the shop's first letter.
- Photograph your card: the app finds the card in the photo, takes its colours and cuts out its logo (drag the box
  to fix it), so every card keeps one clean look but still resembles the real one. You can also show the photo itself.
- Tick "Open this card first" to have the app open straight to that card. Each card also has its own link
  (the page address while the card is open), which you can add to the Home Screen as a shortcut.

## Put it on your iPhone
The camera only works when the app is served over https. Pick one:
1. **Netlify Drop** (no code): go to https://app.netlify.com/drop, sign in, drag this whole folder onto the page.
   You get an https link.
2. **GitHub Pages**: put the folder in a repository and turn on Pages.

Then on the iPhone: open the link in Safari, tap Share, then Add to Home Screen.

## Your data
Cards are stored only on the phone (browser storage). Use the ••• button to copy or download a backup,
and paste it there to restore or move to a new phone.

## Files
- index.html: screens and styling
- app.js: scanning, saving, showing cards, backup
- detect.js: works out code type, kind of card and shop name
- sw.js, manifest.webmanifest, icons/: offline use and home screen install
- lib/: html5-qrcode 2.3.8 (scanning) and bwip-js 4.5.1 (drawing barcodes), both MIT licensed
