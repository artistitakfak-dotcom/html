# Newsletter-safe mode

Choose **Newsletter safe** from **Editing mode** before pasting a newsletter into
**HTML Source**. The source buffer remains the master copy; switching views or
preview widths does not regenerate it.

- **Format newsletter** reindents existing structural lines where it can do so
  without changing copy, attributes or email-specific markup. It leaves
  ambiguous whitespace and already compact markup alone. It does not strip
  comments, CSS, table markup, styles, links or images.
- Click copy in the preview, or select it from **Newsletter text block**. Apply
  the edit to change only that text in the source. Use **HTML Source** for
  structural edits, inline styles, link destinations and Outlook-only copy.
- **Desktop** and **Mobile** render at 800px and 375px in an isolated browser
  frame. Remote images are off by default. These previews exercise responsive
  CSS; they are not Outlook, Gmail or Apple Mail simulations. Preview restrictions
  affect rendering only, not the source or the downloads.
- **Download HTML** and **Download TXT** export the same UTF-8 HTML source under
  different extensions. TXT is for code handoff, not a plain-text email version.
- **General purpose** keeps the original visual controls, including table and
  formatting tools. Destructive cleaning options remain available as opt-ins.
  Use this mode for trusted general HTML, not as an isolated email preview.

## Verify locally

```sh
npm install
npm test
npx playwright install chromium
npm run dev
# In a second terminal:
npm run test:browser
```

The browser runner defaults to `http://127.0.0.1:3000`. Set `BASE_URL` for a
different port or `CHROMIUM_PATH` for an existing Chromium executable. The
included newsletter is synthetic and contains no customer or production data.
