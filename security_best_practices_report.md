# Security Best Practices Report

## Executive Summary
A comprehensive security assessment of the codebase was conducted, focusing on architecture, trust boundaries, and high-risk attack surfaces including Authentication & Access Control, Injection vectors, External Interactions, and Sensitive Data Handling. The audit identified one confirmed high-severity vulnerability related to Access Control (Tenant/Branch isolation). Other areas, such as SQL injection protections and Webhook HMAC validations, were found to be securely implemented.

## High Severity Findings

### ID-1: Privilege Escalation / IDOR via Branch ID Header Spoofing
**Impact:** An authenticated user can view and manipulate data (orders, inventory, cash sessions) of any other branch within the same tenant, leading to data breaches and integrity compromise.

**Attacker Profile:** Authenticated User
**Input Vector:** HTTP Header `x-branch-id`

**Exact Code Path:**
1. In the authentication middleware `requireAuth` ([api/shared/middleware.ts:L36-L45](file:///workspace/api/shared/middleware.ts#L36-L45)), the `branchId` is extracted from the `x-branch-id` HTTP header.
2. If this header is present, it entirely overrides the user's assigned `payload.branchId` without any validation or authorization check.
3. This unvalidated `branchId` is injected into the request context (`req.ctx.branchId`) and passed down to downstream endpoints.
4. Downstream endpoints, such as those for receiving purchase orders ([api/routes/v1-purchases.ts:L157-L194](file:///workspace/api/routes/v1-purchases.ts#L157-L194)) or querying inventory and orders, blindly trust `ctx.branchId`. 
5. Because the backend only enforces `tenantId` isolation at the database layer (e.g., in `store.listOrders` or `store.receivePurchaseOrder`), an attacker restricted to one branch can supply the `x-branch-id` of another branch within the same tenant to view or modify its data (e.g., receiving stock into another branch's inventory).

**Recommended Remediation:**
Update the `requireAuth` middleware to validate that the user is authorized to act on behalf of the `x-branch-id` provided in the header. For instance:
- If users are strictly bound to a single branch, ignore the `x-branch-id` header entirely and rely solely on `payload.branchId`.
- If users can have multi-branch access or specific roles (e.g., `ADMIN`), query the user's permitted branches or check their role before allowing the `branchId` override.

## Audit Complete
No other confirmed medium or higher severity vulnerabilities identified.
