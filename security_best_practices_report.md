# Security Audit Report

## Executive Summary
A comprehensive security audit of the backend application was conducted, focusing on authentication, access controls, injection vectors, external interactions, and sensitive data handling. The audit identified one high-severity vulnerability related to broken access control (IDOR) via HTTP header manipulation, which allows an authenticated user to bypass branch-level isolation. No other medium or high severity vulnerabilities (such as SQL injection, SSRF, or Command Injection) were identified.

## 1. High Severity: Branch Isolation Bypass (Broken Access Control / IDOR)

**Impact:** Privilege Escalation / Data Exposure (High)

**Description:**
The application enforces branch isolation by assigning users to specific branches (`branchId` in the JWT payload). However, the authentication middleware allows any authenticated user to override their assigned `branchId` by simply providing an `x-branch-id` HTTP header. The backend implicitly trusts this header without validating if the user is authorized to access the requested branch.

**Evidence & Exploit Path:**
- **Attacker profile:** Authenticated user (e.g., a cashier restricted to Branch A).
- **Input vector:** `x-branch-id` HTTP request header.
- **Code path:**
  1. The attacker authenticates and receives a valid JWT containing their assigned `branchId` (e.g., Branch A).
  2. The attacker calls `GET /api/v1/settings/branches`, which lacks role-based access control, allowing them to enumerate all branch IDs within the tenant.
  3. The attacker sends a request to a protected endpoint (e.g., `GET /api/v1/orders` or `POST /api/v1/inventory/adjustments`) and injects the header `x-branch-id: <Branch B ID>`.
  4. In `api/shared/middleware.ts`, the `requireAuth` middleware extracts the header and unconditionally overrides the JWT payload:
     ```typescript
     const headerBranchId = req.headers['x-branch-id'] as string | undefined
     const branchId = headerBranchId ?? payload.branchId
     ```
  5. The unauthorized `branchId` is injected into the request context (`req.ctx.branchId = branchId ?? null`).
  6. Subsequent queries (e.g., in `api/infra/postgresStore.ts`) use `ctx.branchId` to fetch or modify records, allowing the attacker to interact with Branch B's data.
- **Resulting impact:** An attacker can view and manipulate orders, inventory, and cash sessions for any branch within the tenant, completely bypassing the intended horizontal access controls.

**Recommended Remediation:**
1. **Remove Unconditional Header Trust:** Do not allow standard users to override their `branchId` via headers. If multi-branch access is a feature, validate the requested `x-branch-id` against a list of authorized branches for that user in the database.
2. **Implement Role-Based Branch Switching:** If only `OWNER` or `ADMIN` roles are allowed to switch branches, enforce this in the middleware:
   ```typescript
   let branchId = payload.branchId
   const headerBranchId = req.headers['x-branch-id'] as string | undefined
   
   if (headerBranchId && headerBranchId !== payload.branchId) {
     if (payload.role !== 'OWNER' && payload.role !== 'ADMIN') {
       throw new ApiError({ status: 403, code: 'FORBIDDEN', message: 'Sem permissão para acessar esta filial' })
     }
     // Optional: Validate that headerBranchId actually belongs to the tenant
     branchId = headerBranchId
   }
   ```
3. **Restrict Branch Enumeration:** Add `requireRole(['OWNER', 'ADMIN'])` to `GET /api/v1/settings/branches` in `api/routes/v1-settings.ts` if standard users do not need to list all branches.
