# Security Best Practices Report

## Executive Summary
A comprehensive security review of the codebase was conducted, focusing on authentication, authorization, injection vectors, and sensitive data handling. The review identified two critical Broken Access Control (IDOR) vulnerabilities that allow unauthenticated external attackers to completely bypass security checks and manipulate tenant configurations and external integration settings. 

## Critical Findings

### [1] Unauthenticated Access to Integrations Configuration (IDOR)
**Impact:** Complete compromise of third-party integration settings for any tenant, potentially leading to unauthorized data access, webhook interception, or malicious modifications.

**Description:**
The integration routes are registered globally without any authentication middleware. In `api/app.ts`, `registerIntegrationRoutes(app)` mounts the integrations router. Inside `api/integrations/routes.ts`, all endpoints (e.g., `POST /connect/:provider`, `DELETE /disconnect/:provider`, `GET /connections`) read the `x-tenant-id` HTTP header directly from the request and trust it to perform administrative operations via `store.updateIntegration` and `store.saveIntegration`. Because `requireAuth` is entirely missing from these routes, an unauthenticated external attacker can send requests with a target tenant ID and manipulate their integration credentials (such as iFood, Mercado Livre, PagSeguro).

**Exploitation Path:**
1. Attacker (unauthenticated) sends an HTTP POST request to `/integrations/connect/ifood` (or `/api/v1/integrations/connect/ifood` depending on the rewrite rule).
2. Attacker includes the HTTP header `X-Tenant-Id: <target_tenant_id>`.
3. Attacker includes a JSON payload with malicious credentials or webhook secrets.
4. The server processes the request without validating user identity or permissions and overwrites the victim tenant's integrations.

**Remediation:**
Apply the `requireAuth` middleware to the integration routes. Additionally, ensure that the `tenantId` is retrieved securely from the authenticated context (e.g., via `getCtx(req).tenantId`) rather than trusting the `x-tenant-id` header directly.
- **Code Reference:** [api/integrations/routes.ts](file:///workspace/api/integrations/routes.ts#L123-L146)
- **Code Reference:** [api/app.ts](file:///workspace/api/app.ts#L134)

### [2] Unauthenticated Access to Modules Management (IDOR)
**Impact:** Unauthorized enabling/disabling of system modules and business types for any tenant, leading to Denial of Service (disabling core features) or unauthorized feature access.

**Description:**
Similar to the integrations vulnerability, the modules management routes lack authentication. In `api/app.ts`, `registerModulesRoutes(app)` is called. In `api/routes/modules.ts`, endpoints such as `POST /enable`, `POST /disable`, and `POST /set-business-type` extract `tenantId` directly from the `x-tenant-id` HTTP header. These endpoints do not use the `requireAuth` middleware, meaning any unauthenticated attacker can alter the enabled modules or business types for any tenant in the system.

**Exploitation Path:**
1. Attacker (unauthenticated) sends an HTTP POST request to `/api/v1/modules/disable`.
2. Attacker includes the HTTP header `X-Tenant-Id: <target_tenant_id>` and a JSON body `{"moduleId": "cash"}`.
3. The server skips authentication and calls `store.disableModule(tenantId, moduleId)`.
4. The victim tenant loses access to the specified module.

**Remediation:**
Apply the `requireAuth` and `requireRole` middlewares to all state-changing endpoints in `api/routes/modules.ts`. Replace the direct header extraction (`req.headers['x-tenant-id']`) with the authenticated context (`getCtx(req).tenantId`).
- **Code Reference:** [api/routes/modules.ts](file:///workspace/api/routes/modules.ts#L182-L192)
- **Code Reference:** [api/routes/modules.ts](file:///workspace/api/routes/modules.ts#L207-L217)

## Medium / Low Findings
No additional medium or higher severity vulnerabilities related to injection vectors or sensitive data handling were confirmed during this assessment. The authentication middleware (`requireAuth`) correctly validates JWTs, and database interactions use parameterized queries appropriately to prevent SQL Injection.
