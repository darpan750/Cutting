# Jeans Manufacturing Cutting Book

A mobile-first lot register with a React frontend and a Supabase PostgreSQL backend. Each normalized lot number is its database primary key. The register starts empty apart from even sizes 14 through 42. All production records live in the shared Supabase project.

**[Open and install Cutting Book](https://darpan750.github.io/Cutting/).** Sign in with your Cutting Book account. If your browser does not show an install prompt, use Safari’s Share → Add to Home Screen on iPhone or the Install app command in your browser menu on Android and PC.

## What the register covers

- Lot details, order and style references, fabric types, batches and barcodes, inward metres, shrinkage, and fabric reconciliation.
- Actual piece counts or ratio × layers, with separate balance pieces by size, batch, and fabric. Size columns, display order, and custom fields are configurable.
- Karigar jobwork issue and receive rows within each lot, including damage, pending pieces, rate, and sign-off. The lot also has a printable register with signature lines.
- Dashboard, searchable lots, date/style/fabric filters, audit history, and production reports by lot, date, fabric, size, or total. Reports download as `.xlsx` and `.pdf` and can be printed.
- Installable PWA with shared online data. The app displays an offline notice, and saving requires connectivity. Supabase Auth persists the sign-in session on the device.

## Local setup

1. Install Node.js 22.12 or newer. Open a terminal in this directory.
2. Run `npm ci` to install the versions listed in `package-lock.json`.
3. Complete steps 1–4 in [Deployment](DEPLOYMENT.md) to get a Supabase project, database, and first admin account.
4. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the project. The app requires the public publishable key. Keep secret keys and database passwords in Supabase or your own secret manager.
5. Run `npm run dev` and open the address Vite prints, normally `http://localhost:5173/`. Sign in using the account you created in Supabase.

## Using the register

Open **New Cutting** to record one fabric and several rolls in one transaction. Cutting No. identifies the lot and stays reserved while the lot is active or archived. Enter original roll metres, P (number of parts in the cloth), metres previously used for samples, and any other use.

Select **Fabric** (LYCRA, NON LYCRA or LINEN), **Fit** and **Belt Type**. Fit and belt type are optional. Existing colours stay on older lots until edited. When repeating an older colour, choose the fabric for the new lot.

Start typing **Repeat Lot No.** to see up to six matching active lots with their design photos. Numbers starting with your text appear first. Tap a lot or use the arrow keys and Enter to choose it. Escape closes the suggestions. Type more characters to narrow the list. Lots without a photo are still selectable.

A new cutting can reuse both design photos, sort number, fit, belt type, single fabric, single lay length, multiplier and regular size selection. The new lot keeps its own date, rolls and quantities. You can keep your edits or choose **Use previous lot details** to replace conflicting fields. If no lot is found you can still enter a reference from a paper register. Use **Load details** to look up an existing reference on a reopened draft or in **Edit lot**. Search the Cutting Book for a lot number to find repeats.

Use **Camera** or **Gallery** for either design photo. When photo 2 is empty, the first Gallery picker accepts two images together. Each image can be up to 25 MB and is resized to a JPEG of up to 256 KiB. Tap either thumbnail to enlarge it. You can replace or remove either photo independently in **Edit lot**. Saving the cutting shares both images with people who can view the lot. Drafts and their photos stay on the current browser.

Each new fabric roll starts with **P = 1** and one linked row in **Size-wise Cutting**. Set Parts to 2 for two rows on that bale. Two rolls with one part each give two rows. The worksheet accepts 1–250 parts per roll. Reducing Parts removes only empty rows. Clear or move any extra filled rows first. **Add Row** still lets you enter extra cuts manually. Blank cutting rows are skipped when saving.

New sheets use the active size catalogue for regular pieces, initially 14, 16, 18 and so on up to 42. **Balance Pieces** starts with no size columns. Use its own **Add Size** to choose, sort or remove sizes independently. Admins can type new labels separated by commas. They join the shared catalogue when the cutting is saved. Saved drafts keep their own rows and sizes.

Enter **Layer width** in inches separately for each bale under **Fabric Rolls**. Enter **Length shrinkage** and **Width shrinkage** in percent for the sheet. The saved lot shows widths beside each bale. Use the pencil on a roll to change its measurements. Repeat lots copy common shrinkage values and leave the new rolls' widths for you to enter. Older drafts retain their shared width on the original rolls. These optional measurements do not alter fabric consumption.

**Fill All Sizes** applies a quantity to one row in the selected grid. With equal quantities the sheet uses that quantity as the layer count. Enter layers for uneven sizes or override main metres. Automatic main metres = lay length × layers × the editable multiplier (initially 2). P does not change the multiplier. Use **Balance Pieces** for additional pieces from leftover fabric. Choose the bale, enter a piece count for each selected size, and record the total fabric used and notes once per row. Roll balance is the remaining fabric in metres. Sample and other usage count once per roll, and balance quantities count once in production.

**Fabric difference by bale** shows inward metres minus all usage assigned to that bale. A negative value means the calculated or recorded use exceeds the metres entered. Check the bale assignment, layers, multiplier and lay length, or enter measured main metres. A positive lot net can still include a short bale. The saved lot also deducts any wastage entered later.

**Save Draft** keeps one draft for the current account on this browser. **Save Cutting** saves to the shared database and clears the local draft. **Print PDF** opens the print dialog. Select Save as PDF to download. Use the top-right initials for Settings, Overview, installation and sign-out.

To start a lot without cutting quantities, use **Cutting Book → Create empty lot**. You can also use the individual entry workflow for lots with multiple fabrics, custom fields and ratio entry.

1. Create a lot and enter the dates and order details. Lot numbers are trimmed and stored in uppercase. The number stays fixed after creation.
2. In the lot, select a fabric, then add one or more rolls for that fabric.
3. Add a cutting entry, select its batch, and enter the size quantities. For ratio entries, add layers and a ratio for each relevant size. Enter the material used in the main and balance cuts. The form can copy marker length × layers into main metres for review.
4. Review the lot reconciliation, add jobwork and remarks, then ask an admin to select **Close lot** on the lot page. Closing requires a positive cutting quantity. Previously completed lots appear as **Closed**.
5. Use **Print lot** for the register and **Reports** for PDFs and Excel workbooks. The report date range uses each cutting entry’s date. Lot-search date range uses the lot date. Lot search accepts dates in `YYYY-MM-DD`.

### Register conventions

- Total pieces = main pieces + balance pieces. Remaining fabric = inward metres − main metres used − balance metres used − sample − other − wastage. A negative remaining value highlights a batch to review. Average = total inward metres ÷ total pieces, calculated separately for each bale and for the whole lot. With no pieces, the average is shown as a dash.
- Jobwork amount = issued pieces × rate, following the reference sheet. Pending pieces = issued − good received − damaged. Jobwork quantities are tracked separately from cutting production.
- The default timezone for today's dashboard and history display is Asia/Kolkata. Custom fields can be added for lot, batch, cutting, and jobwork. Confirm the plant’s terms and units before defining an unclear field. Ambiguous reference abbreviations and automatic balance allocation have no predefined rule. The reference values appear in calculation tests only.
- Reports use active lots and count each productive cutting entry once in the grand total. An entry cutting several sizes can appear in several size rows. Per-group entry counts therefore need not add up to the grand total.
- PDF downloads render visible text using the device's fonts. This supports available local scripts and produces an image-based PDF. Browser print is also available for the report and lot register.

### Permissions and shared editing

Admins can open **Settings → Create login** to choose a staff or viewer login ID, name and password. Use 3–32 letters, digits, underscores or hyphens for the ID and start with a letter or digit. Enter at least 10 password characters. Share the details privately. The new employee signs in with that ID. Existing email logins keep working. Username accounts have no recovery mailbox. An admin can deactivate a lost login and create a new ID. The register does not store readable passwords.

Open a lot to see the design photos, piece counts, and consumption by bale. Tap the photo to enlarge it. The information icon opens detailed measurements and notes. Use **Fabrics** to manage fabrics and **•••** for print, report and archive actions.

| Role | Access |
| --- | --- |
| Admin | Full register access. Closes, reopens, edits, archives, restores and permanently deletes archived lots, manages members and settings, and sees audit history. |
| Staff | Creates lots and adds or edits entries on open lots. Can read closed lots and run reports. Cannot close, reopen, delete or restore records. |
| Viewer | Can only search and view closed, unarchived lots and their design photos. No editing, history, reports or settings in the app. |

An admin can correct a closed lot directly. **Reopen lot** lets staff resume work and removes the lot from viewer access until it is closed again. Removing the final cutting quantities also reopens a lot. Assign access under **Settings → Members**.

Every production mutation goes through a PostgreSQL transaction. The database locks the lot and compares its revision with the one the editor opened. If someone saves first, the second save is rejected and its draft stays visible for review. Close and reopen the editor to see the current record before reapplying changes. With Supabase Realtime, foreground devices refresh when the register changes. Focus, reconnect, and a periodic refresh catch missed events.

Use **Settings → Rename or hide fields** to choose field names and hide optional fields. Blank custom names restore the original labels. Saved values stay in the database and reappear when you unhide a field. Use **Edit custom fields** to rename or deactivate fields you added.

The Cutting Book lists lots by ascending lot number across pages, including filtered and archived results. Editing a lot leaves its position unchanged. Older colour names remain visible separately until a fabric is selected. Where a previous fit combines two labels, review the suggestion in **Edit lot** before saving it.

Choose **Add roll** to enter one or more rolls on the cutting worksheet. Save them alone with **Save Rolls**, or enter quantities and choose **Save Cutting**. **Add cutting entry** opens the same worksheet for saved bales. Shaded rolls are already recorded. Enter only additional pieces, choose balance sizes separately and check the projected lot totals. **Advanced entry** retains ratio entry, waste and custom fields. These additions save as one transaction and leave the New Cutting draft alone.

**Edit lot** opens the entire saved worksheet, including both design photos. Review the prefilled values, change sizes and rolls, and expand the sections below Balance Pieces for lot remarks, roll information, cutting details and jobwork. Mixed lay lengths and shrinkage appear on their respective rows. The lot number stays fixed. **Save Changes** applies the edits together. **Cancel** returns to the saved record. A conflicting edit on another device prevents overwriting the newer revision. The New Cutting draft remains separate. You can also use **Edit** beside an individual entry. Entries can be deleted when their dependencies allow it, and the audit log keeps their previous values. Auth login and active register membership are both required to see production data.

### Archive, restore or release a lot number

1. An admin can open an active lot and choose **••• → Archive lot**. This removes the lot from active reports and keeps its records and number.
2. Open **Cutting Book → Archived**, then open the lot. Choose **Restore lot** to recover it.
3. To release the number instead, choose **Permanently delete**, type the exact lot number and confirm. This cannot be undone. The register removes the lot, photos, fabric, cutting and balance quantities, jobwork and associated history. The general audit log records who deleted a lot and when, without its number or contents. Other lots keep their own data, including historical repeat numbers.
4. Open **New Cutting** to use the same number for a fresh lot.

## Checks

```sh
npm test
npm run build
npm run preview
```

The tests run the production calculations and load the migrations into an isolated PostgreSQL test runtime. Test accounts and records are ephemeral and never become part of the hosted database. Use the [deployment verification steps](DEPLOYMENT.md#verify-on-two-devices) for hosted Auth, Realtime, exports, and installation.
### Keyboard navigation

On a cutting worksheet, use ← and → to move through editable boxes. Use ↑ and ↓ to move along a column. Typing replaces the selected value. Open a dropdown with Alt + ↓ or Space. Repeat lot suggestions keep their own up and down controls.

### Multiple lays and size groups

- Enter a default lay length, then override **Lay (m)** on any cutting row. For a subset of sizes enter Layers or actual Main (m). Quantities are always the pieces entered.
- For leftover cloth select **MIX** on a cutting or balance row. The app deducts dedicated rows, samples, other use, waste and previous usage before drawing from each bale in proportion to what remains. MIX cutting rows draw first, then MIX balance rows. A shortage must be resolved before saving. Individual bale averages are blank where pieces span bales.
- Enter **m/pc** to multiply a balance row's total pieces by its fabric rate. Leave it blank to enter total metres manually.
- Choose **Add group**, select sizes and check the measured main and balance fabric. A shared row divides its metres by actual piece count. The remaining fabric appears separately as samples, other use, waste and net difference. Each size can belong to one group. Each group receives a share of positive outside-cutting metres proportional to its regular plus balance pieces out of all lot pieces, including ungrouped sizes. The group average is (measured group metres + share) ÷ group pieces. This affects averages only. It leaves physical bale usage and saved measured cuts unchanged. If cutting exceeds inward fabric, the shortage stays visible and no extra metres are shared. The lot average still uses all inward fabric and all pieces.
- Enter **Cutting Master** and **Jobber** on the worksheet. The lot view, PDF and Excel reports include both names.
- Reports include the lay and MIX breakdown and the group averages in print, PDF and Excel. Partial lot filters omit group averages. Cross-fabric MIX rows are grouped as MIX.

### Stitching job cards

Open **Cutting Book**, select a lot and choose **Add jobwork** under **Stitching job card**. The card reads sizes, regular pieces and balance pieces from the lot. Enter a jobber, issue date, one rate per piece for the lot, and optional row numbers, thread codes and instructions. Save the card to access it from an admin account. Open View job card to print, download or share the PDF including the rate and payment status. Use **Edit lot** to correct the source quantities. The separate issue and return register retains earlier entries.

Only an admin can choose **Change payment**, select **Paid** or **Pending** and press **Save payment**. This also works on closed lots. Archived lots remain read-only. Staff and viewers cannot read or edit stitching cards. The payment flag records a status only and does not transfer funds.
