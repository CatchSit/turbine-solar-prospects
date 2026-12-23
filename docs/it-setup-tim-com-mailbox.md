# Microsoft 365 setup: let the Turbine CRM read tim@turbineenergyuk.com

**For:** the administrator of the **turbineenergyuk.com** Microsoft 365 account
**Time needed:** about 15 minutes, plus up to 2 hours for Microsoft to apply it
**Requested by:** Greg

The CRM shows emails between our sales team and customers on each customer's record. It already does this for the turbineenergyuk.co.uk mailboxes. The .com is a separate Microsoft 365 account, so it needs its own setup.

The CRM gets **read-only** access to **one mailbox**, tim@turbineenergyuk.com. It never sends, deletes or changes mail, and doesn't store the message text. **Please don't grant Mail.Read in Entra:** that would open every mailbox in the account.

Sign in to everything below with a **turbineenergyuk.com** admin account, not a .co.uk one.

## 1. Register the app

1. Go to **entra.microsoft.com**, then **App registrations → New registration**.
2. Name it `Turbine CRM mail sync`. Choose accounts in this organisation only, leave Redirect URI empty, and click **Register**.
3. From the **Overview** page, copy the **Application (client) ID** and the **Directory (tenant) ID**.
4. Go to **Certificates & secrets → New client secret**, with a 24-month expiry. Copy the **Value** straight away, as it is only shown once.
5. Leave **API permissions** alone.
6. Go to **Enterprise applications**, open **Turbine CRM mail sync**, and copy its **Object ID**. This is different from the IDs in step 3.

## 2. Allow it to read Tim's mailbox only

In PowerShell, replacing the two placeholders:

```powershell
Connect-ExchangeOnline

New-ServicePrincipal -AppId "<Application (client) ID>" -ObjectId "<Enterprise app Object ID>" -DisplayName "Turbine CRM mail sync"

New-ManagementScope -Name "CRM Mail Sync Tim" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'tim@turbineenergyuk.com'"

New-ManagementRoleAssignment -App "<Application (client) ID>" -Role "Application Mail.Read" -CustomResourceScope "CRM Mail Sync Tim"
```

If `Connect-ExchangeOnline` isn't recognised, run `Install-Module ExchangeOnlineManagement -Scope CurrentUser` first. If Exchange says the organisation needs customising, run `Enable-OrganizationCustomization`, wait, and try again.

## 3. Check it

```powershell
Test-ServicePrincipalAuthorization -Identity "<Application (client) ID>" -Resource tim@turbineenergyuk.com
```

It should show **InScope: True**. Any other mailbox in the account should show False.

## 4. Pass on three values

Greg needs the Directory (tenant) ID, the Application (client) ID and the client secret Value. Please share the secret through a password manager, **not in a plain email**.

The secret expires after 24 months, so a new one will be needed before then. To cut off access at any time, delete the app registration.
