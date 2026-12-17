You are helping me finish a security fix for my online shop. The code fix is already merged on GitHub; what is left is applying the database change in Supabase and checking the live site. Work in new tabs in my Chrome, where I'm already signed in to GitHub, Supabase and Netlify.

Rules:
- Never show, copy into chat, or type any secret key (service_role key, secret keys, Razorpay or Resend keys) anywhere except where a step says so. The only key you may use is the **publishable / anon** key, and only in step 4. Never print its value in your replies.
- Do not change any other settings, delete anything, or run any SQL except what is written below.
- If something fails or looks different from what I describe, stop and tell me exactly what you saw (error text, screenshot). Do not improvise fixes.

## Step 1: Check the Netlify deploy
1. Open https://app.netlify.com and open the site **shop3dprintmonk**.
2. Open **Deploys**. The newest production deploy should come from the merge of pull request #3 ("Security: lock down shop_* function grants…") and should show **Published**.
3. If it is still building, wait until it finishes. If it failed, stop and send me the last ~30 lines of the deploy log.

## Step 2: Re-run the shop database script in Supabase
1. Open https://github.com/dumbodealer-dev/shop3dprintmonk/blob/main/supabase/shop-schema.sql
2. Click the **Copy raw file** button (the copy icon above the code) to copy the whole file. Check that the file ends with a block titled `Lock down shop functions (keep this block LAST)`.
3. Open https://supabase.com/dashboard and open the project this shop uses. If there is more than one project, ask me which one before going on.
4. Go to **SQL Editor**, click **New query**, paste the whole file, and click **Run**.
   - It is safe to run on the live database: it doesn't delete or overwrite data.
   - If Supabase warns about "destructive operations", that's expected (the script contains `revoke` statements and re-creates its `updated_at` triggers with `drop trigger if exists`). Confirm and run.
5. It should finish with "Success. No rows returned". If there's an error, stop and send me the full error message.

## Step 3: Verify the functions are locked down
In the SQL Editor, open a new query, run the following, and report the result:

```sql
select p.proname, rp.grantee
from pg_proc p
join information_schema.routine_privileges rp
  on rp.routine_schema = 'public' and rp.routine_name = p.proname
where p.pronamespace = 'public'::regnamespace
  and p.proname like 'shop_%'
  and rp.privilege_type = 'EXECUTE'
  and rp.grantee in ('PUBLIC','anon','authenticated');
```

It **must return zero rows**. If it returns any rows, list them for me.

Then run this and report the result (it should list `shop_rate_limits`):

```sql
select table_name from information_schema.tables
where table_schema = 'public' and table_name = 'shop_rate_limits';
```

## Step 4: Check from outside that the public key is refused
1. In Supabase, go to **Project Settings → API Keys** (or **API**). Note the **Project URL**, and use the **publishable** key (or the legacy **anon public** key). Do NOT use the secret / service_role key.
2. Open a new tab at https://shop3dprintmonk.netlify.app, open DevTools → Console, and run the following, with the two placeholders replaced:

```js
fetch("PROJECT_URL/rest/v1/rpc/shop_dashboard", {
  method: "POST",
  headers: { apikey: "PUBLISHABLE_KEY", "Content-Type": "application/json" },
  body: JSON.stringify({ p_from: "2020-01-01", p_to: "2030-01-01" })
}).then(async r => console.log(r.status, await r.text()));
```

3. Expected: status **401 or 403**, with a body containing `42501` / "permission denied for function shop_dashboard". If it returns **200** with data, stop and tell me immediately.
4. Close DevTools and don't leave the key anywhere.

## Step 5: Check the live shop still works
On https://shop3dprintmonk.netlify.app:
1. The home page, **/products** and one product page load.
2. Add a product to the cart; **/cart** shows it.
3. Open **/checkout** and confirm the page loads. Do not place a real order.
4. Open https://shop3dprintmonk.netlify.app/api/cron/cleanup-uploads. It should show an "unauthorized" response (HTTP 401), **not** a 404 "page not found".
5. Open **/admin**. It should go to the admin sign-in page. If I'm already signed in, open the dashboard and confirm the numbers load.

## Report back
Give me a short checklist covering:
- the deploy status;
- whether the SQL ran OK;
- the verification query row count;
- whether `shop_rate_limits` exists;
- the RPC check status code;
- each step-5 check;

plus any errors, quoted exactly.
