These are synthetic Excel 97–2003 workbooks generated with Apache POI 5.4.1
using `HSSFWorkbook`. They contain no customer data.

- `e2e-tests/test-files/sales.xls` has two worksheets. Sales contains Berlin (1234.5), Madrid
  (875.25), 14 March 2025 formatted as `yyyy-mm-dd`, and an HSSF URL
  hyperlink to `https://example.invalid/report`. Refunds contains −42.75.
- `encrypted.xls` is the same workbook written after calling
  `Biff8EncryptionKey.setCurrentUserPassword("preview")`. This encrypts the
  workbook contents, as opposed to protecting a worksheet from edits.

Keep these fixtures in binary BIFF8 format. Playwright truncates or pads
the response at test time to exercise failure cases.
