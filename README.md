# Books catalog

A Hebrew catalog hosted on GitHub Pages. Books and ratings are read and written
only in Supabase; there is no local catalog, offline queue, or initial-data fallback.
Writes update the screen only after the API confirms success. JSON import merges
by book title and author without deleting unrelated cloud books.

## Account access

The catalog requires a verified email sign-in. Only the email configured by an
administrator in `private.catalog_owner` has database access. The private table
is not exposed by the Data API and browser clients cannot change its contents.
RLS enforces this on every read, insert, update, and delete; `anon` has no table
privileges. Keep email confirmation enabled. Never use user metadata to authorize
access, expose a service-role key, or disable RLS.

The public browser key and project URL are in `cloud-config.js`. Authentication
is kept in memory (`persistSession: false`); reopening/reloading the page requires
a fresh sign-in. No catalog or authentication session is persisted in browser
storage. Theme preference is also kept only for the current page.

## Deployment

1. Configure Supabase Auth Site URL as `https://elianahum-boop.github.io/books/`
   and allow that exact redirect URL. Leave email confirmation enabled.
2. Confirm the sign-in email can be delivered. Supabase's default email service
   limits recipients to organization members; configure SMTP if required.
3. Apply `database.sql` only to a fresh database. Add the verified owner email to
   the private owner table using an administrative connection. Do not commit the
   owner's email or the personal backup to this public repository.
4. Import the catalog using an administrative connection, preserving IDs and
   ratings. The browser never seeds or overwrites the database on startup.
5. Deploy the files via GitHub Pages and test a real sign-in from its email link.

The database was provisioned and the original 305-book backup was verified
field-for-field. The cloud-only version is deployed to GitHub Pages. Auth Site
URL and the exact redirect URL are configured. A sign-in email request from the
live site succeeded; completing sign-in requires opening the received email link.

## Validation

Run `node --test tests/cloud.test.cjs`. This covers shared cloud state, pagination,
authorization, failed writes, missing rows, backup merging, validation, form
preservation on failure, offline blocking, and escaping user-entered text.

The database was separately checked with owner and non-owner JWT contexts inside
a rolled-back test transaction. Anonymous table access is denied.
