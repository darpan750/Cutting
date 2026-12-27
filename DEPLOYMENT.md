# Deploy the cutting register

Use a Supabase project dedicated to this factory and an HTTPS static site at the root of its hostname. The steps below require access to your Supabase project and hosting account.

## 1. Create and secure the Supabase project

In the [Supabase dashboard](https://supabase.com/dashboard), create a project in your preferred region and record its project URL and public publishable key from the Connect dialog or API Keys settings. In Authentication, enable email/password, disable public signup and anonymous sign-in, and set an appropriate minimum password length. If using email invitations and password recovery in production, configure SMTP and test delivery. Supabase documents [Auth configuration](https://supabase.com/docs/guides/auth/general-configuration) and [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp).

## 2. Apply the database migrations

In the project's SQL Editor, open a new query for each file and run the whole file, in this order.

1. [`supabase/migrations/202611210001_cutting_book.sql`](supabase/migrations/202611210001_cutting_book.sql)
2. [`supabase/migrations/202611210002_register_queries.sql`](supabase/migrations/202611210002_register_queries.sql)
3. [`supabase/migrations/202611210003_field_visibility.sql`](supabase/migrations/202611210003_field_visibility.sql)
4. [`supabase/migrations/202612190001_cutting_sheet.sql`](supabase/migrations/202612190001_cutting_sheet.sql)
5. [`supabase/migrations/202612190002_default_sizes.sql`](supabase/migrations/202612190002_default_sizes.sql)
6. [`supabase/migrations/202612200001_lot_design.sql`](supabase/migrations/202612200001_lot_design.sql)
7. [`supabase/migrations/202612200002_lot_roles.sql`](supabase/migrations/202612200002_lot_roles.sql)
8. [`supabase/migrations/202612200003_member_logins.sql`](supabase/migrations/202612200003_member_logins.sql)
9. [`supabase/migrations/202612210001_lay_measurements.sql`](supabase/migrations/202612210001_lay_measurements.sql)

10. [`supabase/migrations/202612210002_bale_width.sql`](supabase/migrations/202612210002_bale_width.sql)
11. [`supabase/migrations/202612220001_purge_archived_lot.sql`](supabase/migrations/202612220001_purge_archived_lot.sql)
12. [`supabase/migrations/202612220002_design_options.sql`](supabase/migrations/202612220002_design_options.sql)
13. [`supabase/migrations/202612220003_append_cutting.sql`](supabase/migrations/202612220003_append_cutting.sql)
14. [`supabase/migrations/202612220004_edit_worksheet.sql`](supabase/migrations/202612220004_edit_worksheet.sql)
15. [`supabase/migrations/202612240001_fabric_planning.sql`](supabase/migrations/202612240001_fabric_planning.sql)
16. [`supabase/migrations/202612240002_auto_allocations.sql`](supabase/migrations/202612240002_auto_allocations.sql)
17. [`supabase/migrations/202612240003_job_card.sql`](supabase/migrations/202612240003_job_card.sql)
18. [`supabase/migrations/202612250001_sheet_order.sql`](supabase/migrations/202612250001_sheet_order.sql)
19. [`supabase/migrations/202612250002_washing_program.sql`](supabase/migrations/202612250002_washing_program.sql)
20. [`supabase/migrations/202612270001_roll_sort.sql`](supabase/migrations/202612270001_roll_sort.sql)
21. [`supabase/migrations/202612270002_job_inward.sql`](supabase/migrations/202612270002_job_inward.sql)

File 18 keeps fabric rolls and cutting rows in worksheet order. Original insert history supplies the initial order for older lots.

File 17 enables the stitching job card and the admin-only Paid / Pending control. It keeps cards in a private table. New cards default to Pending. It does not import or infer historical payments.

File 16 adds the jobber name and updates the report and worksheet functions. Apply it before publishing automatic allocation. Existing lots are retained.

File 15 adds MIX allocations, balance rates, size groups and the fabric report. Apply before publishing the updated worksheet. Existing entries keep their recorded metres.

File 14 adds the transactional Edit Lot worksheet. Run it before publishing the full worksheet editor. It keeps existing role, archive, status and revision checks. Applying the migration leaves saved lots unchanged.

File 13 adds the transactional worksheet for existing lots and sorts the register by lot number before pagination. Install it before deploying the new Add roll and Add cutting entry actions. Existing records are untouched.

File 12 adds belt type and a second optional design photo. Run it before publishing the updated forms. It preserves the first photo, original fabric or colour entries and existing access policies. Both JPEGs share one row in `lot_photos`. Allow up to 512 KiB of image data per lot.

File 11 enables permanent deletion from the archive for admins. Applying the migration does not delete any records. It adds a shared starting revision for new lots so that stale forms cannot change a replacement lot. Deploy the migration before the interface. Test irreversible actions with disposable records in a separate database.

Apply only migrations that have not yet run. Run file 10 before publishing the frontend to save each bale's individual width. Clients using file 9's single sheet width continue to work. No existing records are rewritten.

File 8 attaches staff or viewer membership inside the Auth transaction when the server supplies the designated app metadata. Ordinary signups get no membership. Existing records and assignments are preserved.

Deploy [create-book-login](supabase/functions/create-book-login/index.ts) as a Supabase Edge Function named `create-book-login` before publishing the frontend. Keep JWT verification enabled. Use the dashboard editor or run `supabase functions deploy create-book-login --project-ref YOUR_PROJECT_REF` from this repository. If hosting elsewhere, change the allowed site origin in the function. It uses Supabase's built-in server environment. Never put a service role or secret key in a Vite variable or the static site.

File 6 adds the optional repeat number, photo storage, access rules and transactional save functions. Photos count toward database storage. Include the `lot_photos` table in database backups. No public storage bucket is needed.

File 5 inserts missing even sizes 14–26 and positions active sizes in that range just before the original 28–42 defaults. Existing size IDs, activation settings and saved cuttings are preserved. The settings revision advances once if the catalogue changes. If the website must be rolled back, leave these migrations in place.

For a fresh Supabase project, these migrations create the register, permissions, audit triggers, transactional write functions, report queries, and Realtime publication entries. Apply each migration once. Leave `public` enabled for the Data API. The migration uses Supabase’s `supabase_realtime` publication. [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes).

## 3. Configure account redirects

Under Authentication URL Configuration, set **Site URL** to your production origin, such as `https://cutting.yourcompany.example`. Add the exact local redirect `http://localhost:5173/` while testing, and the production root URL for invitation or recovery links. Update the setting to the real domain before sending live invitations. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).

## 4. Create the first admin and provision other users

Create the first user under **Authentication → Users** with an email and a strong password. Use the email of that existing Auth account in the following SQL. Run it in the Supabase SQL Editor as the project owner.

```sql
insert into public.members (user_id, display_name, role, active)
select id, 'Factory Administrator', 'admin', true
from auth.users
where lower(email) = lower('REPLACE_WITH_YOUR_ADMIN_EMAIL');
```

Confirm that PostgreSQL inserted one row. For staff and viewers, use **Settings → Create login** in the app. For a pre-existing Auth user, choose **Members → Link existing account** and enter the Auth user UUID. Deactivate membership to remove register access. [Supabase Auth users](https://supabase.com/docs/guides/auth/users).

## 5. Build and host the frontend

Set the following build-time environment values locally in `.env.local` or in your hosting dashboard.

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Your project URL, typically `https://PROJECT_REF.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Your public `sb_publishable_…` key or the project’s legacy anon key |

Run `npm ci` and `npm run build`, then publish the contents of `dist/` to an HTTPS static host. On a Git-connected host, set the project root to this folder, the build command to `npm run build`, and the publish directory to `dist`. Keep `/sw.js`, `/manifest.webmanifest`, and `/icons/` at the domain root and let the browser revalidate the service-worker file and `index.html` after a new deployment. Hash navigation works with static hosting. [Vite static deployment](https://vite.dev/guide/static-deploy.html).

For the `darpan750/Cutting` GitHub Pages deployment, build with `npm run build -- --base=/Cutting/` and publish the contents of `dist/` to the root of `gh-pages`. The Supabase Auth Site URL and allowed redirect use `https://darpan750.github.io/Cutting/` including the trailing slash.

## Verify on two devices

Use a test Supabase project or agree on a uniquely numbered test lot before trying the following on the live register.

1. Sign in as staff on two phones. Create a lot on phone A and check that it appears on phone B. Add a colour, batch and cut on A and check B again.
2. Open the same lot edit form on both phones. Save on A, then try to save older values on B. B should show a conflict or stale-draft warning, and the saved values from A should remain.
3. As admin, close a lot with a positive cutting quantity while staff have it open. Confirm staff can read it but cannot save edits. Verify a viewer can only search and view closed lots. Reopen the lot and check that staff can edit and viewers lose access, including by direct link. Confirm that a user without active membership cannot open the register. As admin, check the audit history for the staff changes.
4. Enter a ratio-based cut and a separate balance quantity. Compare the lot total and fabric reconciliation with the paper register. Run all report groups and open the downloaded PDF and `.xlsx` file. Confirm that expected names render on the report device. Print a lot and confirm the selected paper size and scaling.
5. Install from Chrome or Edge, or use Safari **Share → Add to Home Screen** on iPhone. Reopen from the icon and verify the lot is still there. Disconnect and confirm the offline notice, then reconnect and confirm live refresh.
6. Review the size list, confirmed custom fields, and jobwork amount convention with the cutting team before entering production records.
