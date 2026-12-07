# Dashboard implementation

The existing Dashboard view at the app root now uses the Financial Outlook layout from `design/screens/dashboard.html`. The dashboard reads the active organisation’s transactions, bank accounts, chart of accounts and budget targets through the app context. The Studio files remain the reference.

| File | Responsibility |
| --- | --- |
| `src/views/Dashboard.jsx` | Period controls, budget and recurring-expense cards, financial outlook, spending comparisons, bank accounts and prior-period recap |
| `src/views/dashboardData.js` | Calendar ranges, posted activity summaries, recurring-expense detection and balances as at a selected date |
| `src/App.jsx` and `src/components/layout/Sidebar.jsx` | Existing Dashboard navigation, mobile menu, review queue and theme toggle |
| `src/styles/dashboard.css`, `src/styles/tokens.css` and `src/styles/dark.css` | Responsive presentation and shared theme roles |

## Data and behaviour

- Presets end today in Brisbane. Custom dates are inclusive. Prior month always shows the complete calendar month before the selected end month, including activity after the corresponding day of that month. Dashboard dates are independent of other report views.
- Monthly budget cards show recorded spending against full monthly targets. Multi-month presets sum the targets. Custom spans prorate them by calendar days. Historical views use the currently configured targets.
- Cash activity excludes pending imports and transactions classified to asset, liability or equity accounts. Uncategorised transactions contribute to cash movement. Net worth combines bank balances with asset and liability balances from the same journal machinery used by the Balance sheet.
- Scheduled payments are estimates for the next month, based on recent recurring transactions. The estimate uses the last observed amount and day of the month, with dates clamped to the target month. The app has no confirmed schedules or payroll dates.
- Bank cards show the statement balance against the book balance (categorised activity) and the difference, with the account's own colour and the last four digits of its number. Edit on a card saves an account number, statement balance and date to `organisations.settings.bankStatements`; without one, the statement balance is the balance of imported bank activity. Book balance is taken at the statement date. Reconcile and Review reconciled open the account and allocation tab in Transactions, through the selected end date.
- Owed to you and Bills to pay list invoices and bills saved in `organisations.settings.receivables` / `payables` (contact, description, reference, amount, issued, due, paidOn). Mark received / Mark paid sets paidOn. With none saved, the cards show labelled example rows. Any ledger receivable or payable balance is noted beneath.
- The topbar **+** menu (every view) creates an invoice, a bill, spend money or receive money. The last two open the Add transaction modal preset to expense or income, with a bank account picker.
- The projection uses the average of the three completed months before the selected end month. The tile shows the 6-month surplus split by the saved allocation plan (`organisations.settings.surplusPlan`, default Investments 35%, Offset 30%, Cash savings 25%, Bills buffer 10%), or the shortfall when there is none. The expanded panel shows the monthly stack with a net line beside "Where the surplus goes", where the plan's destinations, linked accounts and shares (totalling 100%) can be edited.
- Net worth draws a smoothed line over a faded accent fill with a four-step axis. Hover shows a crosshair and value; dragging (or Shift + arrow keys) compares two dates, shading the range green or red by direction.
- The period summary gauge is a continuous four-band arc (13px stroke, up to 174px wide) with the 6-month target mark.
- Weekly expandable rows, weekday comparison, monthly stacks, cash movement and net-worth comparison all use ledger data. Net worth supports dragging and keyboard range controls. Long history windows sample up to 92 evenly spaced dates. Charts with interactive figures support keyboard access.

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
| Fixed costs, variable costs, runway target, floating shadow and mobile scrim | Added `--chart-fixed-cost`, `--chart-variable-cost`, `--runway-target`, `--shadow-pop` and `--scrim` to the app theme. Weekday, budget and projection series also use `--chart-series-earth`, `--chart-series-rose` and `--chart-series-blue`. |

The app retains its existing amber and indigo palettes and the account avatar and logo styling. The Studio bank-brand and per-budget identity tokens have no direct theme counterparts. Bank dots distinguish account types. Budget tracks use the chart series colours and turn negative when over budget. The dashboard uses the reference’s 4px spacing grid, a 14px base, 20px card padding that steps down to 16px on phones, 44px table rows and 232px and 60px sidebar widths. Shared control radii stay at 8px where the prototype uses 6px.

## Verification

- The production build completed with existing Vite warnings about chunk size and the static/dynamic Supabase import.
- Dashboard helper tests cover the full prior calendar month, year boundaries and leap years, and clamping estimated dates to the destination month.
- The Playwright fixture includes income recorded on the final day of the prior month, an uncategorised bank transaction, recurring expenses and journal receivable and payable balances. It checks the figures, date validation, disclosure controls, reconciliation navigation, keyboard operation and responsive layout at 1280px, 834px and 390px.
