These are synthetic ZIPs for the preview stories and tests.

- `project.zip` contains an empty folder, nested reports with Unicode filenames, and a nested ZIP.
- `partial.zip` has 1,001 numbered text files grouped into batches of 100. Only the first 1,000 should appear.
- `encrypted.zip` contains one password-protected text file with a readable directory. Its test password is `example`.
- `empty.zip` is a valid archive with no entries.
- `corrupt.zip` is a copy of `project.zip` with the end-of-central-directory record removed. Preview should fail and Download should remain available.
