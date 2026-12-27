# The Clockwork Citadel

Clockwork Gaming counter buylist, trade-in, barcode, and Shopify POS intake for Magic: The Gathering, Pokemon, One Piece, Riftbound, and Lorcana.

The v1 prototype runs immediately on a rich sample catalog. Live JustTCG prices and Shopify POS publishing turn on when `JUSTTCG_API_KEY`, `SHOPIFY_CLIENT_ID`, and `SHOPIFY_CLIENT_SECRET` are configured. Without those keys the app stays in Sample / Demo mode.

## Store

- Clockwork Gaming · 357 Canton Road, Cumming, GA 30040
- Shopify: `31ihab-hr.myshopify.com`
- Location: `gid://shopify/Location/88410489030`
- Publish only to Point of Sale `gid://shopify/Publication/215364403398`

## Local

```bash
npm install
npm test
npm run dev
```

Open `/` for the counter and `/estimate` for the customer simulator.

## Buy scale

Locked DA of Dec 26, 2026. See the Counter tab for the cash / store-credit bands, copy caps, sealed rules, and Pokemon slab matrix.
