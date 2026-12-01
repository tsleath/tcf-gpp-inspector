# TCF & GPP Vendor Inspector (Chrome extension)

Lists every third-party domain a page calls and shows, per domain, its **IAB TCF v2.2** and **IAB GPP** compliance status.

## Install (unpacked)

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Click **Load unpacked** and pick this folder (`tcf-gpp-inspector`).
3. On first install the extension downloads the IAB Global Vendor List and CMP list, then builds a domain-to-vendor index in the background (about 30 seconds).
4. Open a site, **reload it** (so requests from the very first one are captured), then click the extension icon.

The badge shows how many third-party domains the current tab has called.

## What it checks

**Data sources**
- **Network**: every request the tab makes (`webRequest`), including consent params in URLs, redirect URLs and OpenRTB/Prebid POST bodies (`gdpr`, `gdpr_consent`, `gpp`, `gpp_sid`, `us_privacy`, `addtl_consent`).
- **Page code**: `script`/`iframe`/`img`/`link` sources in the DOM plus the browser's resource timing list.
- **CMP APIs**: `__tcfapi` (ping and events), `__gpp` (ping and events), `__uspapi`, and `navigator.globalPrivacyControl`.
- **IAB reference data**: GVL v3 (vendor purposes and legal bases), CMP list, and each vendor's device storage disclosure (used to map domains to vendor IDs).

**TCF status per domain**

| Status | Meaning |
|---|---|
| Consent / Legit. interest / Special purposes | The vendor has a legal basis in the page's TC string (vendor bit plus at least one matching purpose). |
| Partial consent | Consent for some declared purposes only (shown in the details). |
| Pre-consent call | Has a basis, but its first request came before the user made their choice. |
| No P1 consent | Has a basis but no Purpose 1 (store/access on device), and the vendor declares cookie use. |
| No legal basis | Neither consent nor LI for this vendor, but it made requests. |
| Fired, no consent | It made requests before any TC string existed. |
| Unmapped | Not matched to a GVL vendor: check by hand or add a mapping in Options. |
| Ambiguous | Several vendors declare this domain. |
| CMP / Exempt / GDPR n/a / No TCF CMP | Not assessed. |

The details also flag unreplaced macros (for example `${GDPR_CONSENT_755}`), `gdpr=1` without a string, and strings on requests that don't grant this vendor consent.

**GPP status per domain**

| Status | Meaning |
|---|---|
| Signal passed / Opt-out passed | A GPP string and a matching `gpp_sid` were sent on its requests. |
| gpp_sid missing / SID mismatch | A string was sent without a usable section ID. |
| Not on requests | No GPP params seen. The vendor might read `__gpp` in the page or receive the signal server-side. |
| Opt-out not passed | The user opted out of sale, sharing or targeted ads (GPP US sections or USP), but this vendor got no signal. |
| No GPP CMP / GPP n/a | Not assessed. |

**Export CSV** saves the full table for audits or tickets. **Open in tab** opens a larger view.

## Options

- **Refresh vendor list & rebuild domain index**: run this after a GVL update.
- **Domain → vendor mappings**: a JSON object of `domain: vendorId`. It overrides automatic matching.
- **Exempt domains**: domains that are listed but not assessed (your own CDNs and sister sites, for example).

## Limitations

- The statuses come from browser-side signals. They are indicative checks, not legal advice, and can't see server-to-server data flows.
- Domain-to-vendor matching relies on vendor disclosures, policy URLs, a small built-in list and your overrides. Some domains will stay unmapped or ambiguous.
- Publisher restrictions, flexible purposes, and the TCF disclosed-vendors and publisher-TC segments are not evaluated.
- CMP APIs are read from the top frame only. Signals posted to the page can, in theory, be spoofed by the page itself.
- Registrable domains use a built-in suffix list, not the full Public Suffix List.
