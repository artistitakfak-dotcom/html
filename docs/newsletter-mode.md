# Newsletter-safe mode

Choose **Newsletter safe** from **Editing mode** before pasting a newsletter into
**HTML Source**. The source buffer remains the master copy; switching views or
preview widths does not regenerate it.

- **Format newsletter** reindents existing structural lines where it can do so
  without changing copy, attributes or email-specific markup. It leaves
  ambiguous whitespace and already compact markup alone. It does not strip
  comments, CSS, table markup, styles, links or images.
- Click directly on the preview and type. Editing and pasting text never
  regenerate the document. Selection across inline formatting preserves the
  original tags. Use Undo or Redo to step through changes.
- Click a heading, image, link, table cell, or other visible element to select
  it. The toolbar formats the selected element. **Element settings** changes
  typography, colors, spacing, size, link destinations, and image attributes.
  **Select parent** moves from nested text to its containing cell, table, or
  other element. The toolbar also sets page background and inserts links,
  email-style buttons, headings, paragraphs, lists, dividers, and tables. Use
  the table tools for authored simple grids. The editor refuses visual
  structural changes when it cannot safely locate a source range or preserve
  a complex table; use HTML Source in these cases. Use that view for advanced
  CSS and hidden client-specific markup as well. For a button with both
  a visible HTML link and an Outlook VML version, update the matching VML text
  or URL in HTML Source as well.
- **Desktop** and **Mobile** render at 800 px and 375 px in an isolated
  browser frame. Turn off **Edit in preview** for a clean reading view.
  External HTTPS images, stylesheets, and fonts are opt-in. The sandbox
  blocks scripts, forms, and link navigation. Restrictions affect the
  preview only; exports retain the original URLs and markup. Use fully
  qualified HTTPS asset URLs when testing a newsletter.
- These are browser previews, not Outlook, Gmail or Apple Mail simulations.
  The regression suite checks that the preview and exported HTML agree at
  the same viewport width on element geometry, spacing, fonts, colors,
  alignment, and image sizing. For an actual send, test the final CRM output
  in Gmail web and mobile and the other clients that matter to your audience.
- Use **Check links & images** for missing or malformed references, missing
  alt text, placeholders, and export portability warnings. This is a source
  check and does not visit links or verify hosted files are online.
  **Check responsive layout** measures horizontal overflow at 375 px and
  800 px with remote assets off. Checks report issues without rewriting the
  newsletter. Run them again after making edits.
- For a new image, select a paragraph, cell, or nearby image, then use
  **Add image**. Use an HTTPS URL or upload an image from your computer. New
  images have an explicit fallback width for old email clients, scale down
  to fit that content area and keep their aspect ratio on narrow screens.
  Use **Fit image** to fix an existing image without changing other images.
- **Export PDF** loads the newsletter and its HTTPS or embedded images in
  an isolated local frame at desktop width. In the browser print dialog,
  select **Save as PDF**, enable **Background graphics**, and disable
  **Headers and footers**. Images that render in the print view are part of
  the PDF itself. Use fully qualified HTTPS URLs for hosted assets. PDF is
  paginated browser output, not a rendering of Outlook-only conditionals.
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
The PDF checks use Poppler tools (`pdfimages`, `pdftotext`, and `pdftoppm`).
