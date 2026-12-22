# Accounts, Passwords, Roles & Security

Kinatik starts cleanly with zero dummy starter users and secures workspace access with per-user salted `scrypt` password hashes, 30-day session tokens (`user_sessions`), and role-based route authorization.

![Sign Up and Sign In Gate](/screenshots/01-auth-signup.png)

---

## Account Creation & Authentication

- **Auth Gate (`AuthScreen`)**: Unauthenticated browser sessions are routed to **Sign In / Create Account**. Existing local workflows, providers, assets, and connections remain intact inside `~/.kinatic/kinatik.db` and become available immediately after signing in.
- **Self-Signup Defaults to Admin**: Creating an account on the **Create Account** tab assigns **`admin`** by default so the workspace creator can invite teammates, reset credentials, and manage role assignments.
- **Password Storage**: Every password is hashed with Node `crypto.scryptSync` using a unique 16-byte random salt (`salt:hash`) and verified with `crypto.timingSafeEqual`. `password_hash` is never returned in any API payload.
- **Change Own Password & Sign Out**: Any signed-in user can update their own password under **Account → Profile & Appearance → Change My Password** (`POST /api/auth/change-password`) or click the header **Sign Out** icon (`POST /api/auth/logout`).

---

## Inviting Accounts, Password Resets & Admin Promotion

Open **Account → Users & Access Roles** (`Admin` only):

![Account Users and Access Roles](/screenshots/10-account-users-roles.png)

1. **Invite / Create Account (Email + Password)**:
   - Fill **Full Name**, **Email**, **Login Password** (minimum 6 characters, with show/hide toggle), and **Role** (`Admin`, `Editor`, or `Readonly`), then click **Invite User** (`POST /api/users`).
   - That teammate can immediately sign into Kinatik on the **Sign In** tab using the exact email and password set by the Admin.
2. **Change / Reset Account Password**:
   - Click **Password** on any user row to enter a new password (`PATCH /api/users/:id/password`). Existing sessions stay protected and future logins require the new password.
3. **Promote or Change Roles**:
   - Use the per-user dropdown to switch any account between `Admin`, `Editor`, and `Readonly` (`PATCH /api/users/:id`). Built-in safeguards block deleting or demoting the last remaining Admin account.
4. **Role Preview (`Use Role`)**:
   - Admins can click **Use Role** on any row to preview the UI under that user's permissions (`Return to Admin` restores Admin view).
   - Non-admin signed-in users are strictly enforced to their authenticated session role on the server — `x-kinatic-user-id` headers cannot escalate privileges.

---

## Role Permission Matrix

| Capability | `Admin` | `Editor` | `Readonly` |
| :--- | :---: | :---: | :---: |
| View Flows, Studio & Analytics | Yes | Yes | Yes |
| Run & Step Workflows | Yes | Yes | Yes |
| Edit Flows, Library, Attachments & Connections | Yes | Yes | No |
| Manage AI Models & Raw Provider Keys | Yes | No | No |
| Create / Revoke Workspace API Keys (`kf_live_...`) | Yes | No | No |
| Invite Users, Reset Passwords & Change Roles | Yes | No | No |

---

## Workspace API Keys

Create and revoke local Bearer keys (`kf_live_...`, SHA-256 hashed at rest in `api_keys`) under **Account → Workspace API Keys** for gating `POST /api/hooks/:slug` webhooks.

---

## License (`FSL-1.1-ALv2`)

Kinatik is distributed under the **Functional Source License, Version 1.1, ALv2 Future License (`FSL-1.1-ALv2`)** — see [LICENSE](https://github.com/ullas-ac/kinatik/blob/main/LICENSE). Each release converts automatically to **Apache-2.0** two years after its release date.
