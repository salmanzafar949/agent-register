# API

Amounts are integer cents. Days are `YYYY-MM-DD`.

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/invoices` | Create an invoice from `customer`, `region`, `lines`, `issued`, `due`. |
| GET | `/invoices/:id` | One invoice, with its subtotal, tax and total. |
| POST | `/invoices/:id/pay` | Mark an invoice paid today. |

Errors are `{ "error": { "code", "detail" } }` with code `not_found` (404), `conflict` (409) or `invalid` (422).
