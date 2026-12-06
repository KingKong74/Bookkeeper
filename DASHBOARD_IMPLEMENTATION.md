# Dashboard implementation

The existing Dashboard view at the app root now uses the Financial Outlook layout from `design/screens/dashboard.html`. The dashboard reads the active organisation’s transactions, bank accounts, chart of accounts and budget targets through the app context. The Studio files remain the reference.

| File | Responsibility |
| --- | --- |
| `src/views/Dashboard.jsx` | Period controls, budget and recurring-expense cards, financial outlook, spending comparisons, bank accounts and prior-period recap |
| `src/views/dashboardData.js` | Calendar ranges, posted activity summaries, recurring-expense detection and balances as at a selected date |
| `src/App.jsx` and `src/components/layout/Sidebar.jsx` | Existing Dashboard navigation, mobile menu, review queue and theme toggle |
| `src/styles/dashboard.css`, `src/styles/tokens.css` and `src/styles/dark.css` | Responsive presentation and shared theme roles |

## Data and behaviour

- Month, quarter, six-month and year presets are rolling calendar windows ending today in Brisbane. Custom ranges accept inclusive dates. The recap compares the equivalent elapsed portion of the preceding preset or the same number of days for a custom range. Dashboard controls own their date range and report links open the app’s existing report views.
- The monthly hero uses recorded spending and the full monthly targets. Multi-month presets sum the monthly targets, and custom spans prorate them by calendar days. Historical views use the configured targets available in the current app context.
- Activity excludes pending imports and transactions classified to non-income or non-expense accounts. Uncategorized transactions still contribute to cash movement. Net worth is the sum of tracked bank-account book balances and can differ from the full Balance sheet, which includes journal activity and other assets and liabilities.
- The recurring-expenses card shows the latest recorded instances where the same merchant or description appears at a similar price once per observed month. The spending cards use this pattern to estimate fixed costs. Cash runway uses transaction and savings balances less credit card debt, divided by the selected period’s monthly expense rate.
- The projection extrapolates the three completed months before the selected end month. Its ring shows projected cash inflows and outflows, and its detail panel charts cumulative projected net movement. Chart figures are available by keyboard through tables or disclosures.
- Scheduled-payment and payday dates, statement balances, reconciliation queues, receivables and supplier invoices were omitted because the app lacks those data sources. The prototype’s illustrative investment and savings allocations were replaced with the cash movement projection. The net-worth detail offers dated figures and a Balance sheet link in place of the prototype’s drag comparison. The weekday comparison uses a table of actual daily spending.

## Theme mapping

| Studio role | App role |
| --- | --- |
| Canvas, card, sunken and hover surfaces | `--sand`, `--bg-card`, `--sand3`, `--sand2` |
| Primary, secondary and muted text | `--ink`, `--stone2`, `--stone`. Dashboard captions use `--stone2` for readability. |
| Hairline and strong borders | `--bd`, `--bd2` |
| Accent, hover, tint, link ink and text on accent | `--a`, `--a-hover`, `--al`, `--a2`, `--a-on` |
| Sidebar canvas and selected state | `--sb-bg`, existing Sidebar selectors, `--a-tx` and an accent tint |
| Positive, negative and review | `--pos`, `--neg`, `--attn` and their existing soft variants |
| Income, expenses and earlier periods | `--chart-in`, `--chart-out`, `--chart-muted` |
| System font and card/control radii | `--font-sans`, `--rl` at 12px, `--rr` at 8px |
| Fixed costs, variable costs, runway target, floating shadow and mobile scrim | Added `--chart-fixed-cost`, `--chart-variable-cost`, `--runway-target`, `--shadow-pop` and `--scrim` to the app theme. |

The app retains its existing amber and indigo palettes and the account avatar and logo styling. The Studio bank-brand and per-budget identity tokens have no direct theme counterparts. Budget tracks use the app accent and turn negative when over budget. The dashboard uses the reference’s 4px spacing grid, a 14px base, 20px card padding that steps down to 16px on phones, 44px table rows and 232px and 60px sidebar widths. Shared control radii stay at 8px where the prototype uses 6px.

## Verification

- `npm run build` completed with the existing chunk-size and dynamic import warnings.
- `npm test` passed all 1,129 tests on the staged main snapshot across 36 files.
- Scoped ESLint passed for the dashboard, data helpers and Sidebar. Repository-wide lint still reports existing issues in other code, including the pre-existing `sendPrompt` reference in `App.jsx`.
- Playwright checked the read-only Supabase fixture at 1280px, 834px and 390px. It checked posted totals, sidebar widths, horizontal overflow, mobile keyboard dismissal and focus restoration, expandable outlook panels, weekday detail, date validation, the empty period and dark-mode switching. The app and Studio screenshots were compared at the same widths.
