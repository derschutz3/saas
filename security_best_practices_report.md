# Security Assessment Report

## Executive Summary
An automated security assessment was performed on the codebase to identify exploitable vulnerabilities of medium severity or higher. The audit mapped the codebase architecture, examining authentication flows, injection vectors, external interactions, and sensitive data handling. Two confirmed vulnerabilities were identified: a High-severity Broken Access Control (BOLA) issue in the branch selection middleware, and a Medium-severity CSV Formula Injection in the reports export module. Both findings have clear exploitation paths and immediate remediation steps are provided below.

## High Severity

### [FINDING-01] Broken Access Control (BOLA) via `x-branch-id` Header Override
**Impact:** A restricted user can escalate their privileges to access and manipulate data (inventory, sales) of unauthorized branches within the same tenant.

*   **Attacker Profile:** Authenticated user with restricted branch access (e.g., users with roles `STOCK` or `OPS` assigned to a specific `branchId`).
*   **Input Vector:** `x-branch-id` HTTP header in API requests.
*   **Code Path:**
    1.  The user authenticates and receives a JWT where `payload.branchId` is restricted to their assigned branch.
    2.  The attacker sends a request to any branch-scoped endpoint (e.g., `POST /api/v1/inventory/exits`) including the header `x-branch-id: <target_branch_id>`.
    3.  In `api/shared/middleware.ts` (lines 36-43), the `requireAuth` middleware blindly prioritizes the header over the JWT payload without checking the user's role:
        ```typescript
        const headerBranchId = req.headers['x-branch-id'] as string | undefined
        const branchId = headerBranchId ?? payload.branchId
        ```
    4.  The request context `ctx.branchId` is updated to the attacker-controlled branch, allowing unauthorized operations.
*   **Impact:** Privilege Escalation / Unauthorized Data Modification. An attacker can alter inventory balances and view sensitive sales data across all branches of the tenant.
*   **Remediation:** Modify `requireAuth` in `api/shared/middleware.ts` to only allow `x-branch-id` overrides if the user is explicitly authorized to do so (e.g., if their `payload.branchId` is `null` indicating global tenant access):
    ```typescript
    const headerBranchId = req.headers['x-branch-id'] as string | undefined
    let branchId = payload.branchId
    if (payload.branchId === null && headerBranchId) {
      branchId = headerBranchId
    } else if (payload.branchId !== null && headerBranchId && headerBranchId !== payload.branchId) {
      next(new ApiError({ status: 403, code: 'FORBIDDEN', message: 'Acesso negado à filial solicitada' }))
      return
    }
    ```

## Medium Severity

### [FINDING-02] CSV Formula Injection in Sales Reports Export
**Impact:** Malicious input injected into customer fields can execute arbitrary commands on the administrator's local machine when opening the exported report.

*   **Attacker Profile:** External customer (via integration/webhook) or any internal authenticated user capable of creating orders.
*   **Input Vector:** The `customerName` or `notes` fields during Order creation.
*   **Code Path:**
    1.  The attacker creates an order (e.g., via delivery integration) where `customerName` starts with a formula character, such as `=cmd|' /C calc'!A0`.
    2.  The application saves this order to the database.
    3.  An administrator downloads the CSV report via `GET /api/v1/reports/sales/export`.
    4.  In `api/routes/v1-reports.ts` (lines 446-453), the `escape` function properly handles commas and quotes but fails to neutralize formula prefixes:
        ```typescript
        const escape = (v: unknown): string => {
          if (v == null) return ''
          const s = String(v)
          if (s.includes(',') || s.includes('"') || s.includes('\n')) {
            return '"' + s.replace(/"/g, '""') + '"'
          }
          return s
        }
        ```
*   **Impact:** Client-Side Remote Code Execution (RCE). When the administrator opens the downloaded CSV file in spreadsheet software (like Microsoft Excel), the software attempts to evaluate the formula, leading to arbitrary command execution on their workstation.
*   **Remediation:** Update the `escape` function in `api/routes/v1-reports.ts` to neutralize fields starting with `= `, `+`, `-`, or `@` by prepending a single quote `'`:
    ```typescript
    const escape = (v: unknown): string => {
      if (v == null) return ''
      let s = String(v)
      if (/^[=+\-@]/.test(s)) {
        s = "'" + s
      }
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return '"' + s.replace(/"/g, '""') + '"'
      }
      return s
    }
    ```