# Postman collection — M4.5

`webhook-delivery-system.postman_collection.json` covers every documented v1 route, both authentication modes, environment variables, positive flows, and negative cases. `local.postman_environment.json` is the matching environment template.

The collection has **6 folders and 81 requests**:

| Folder | Coverage |
|--------|----------|
| `01 API keys (Admin — X-Bootstrap-Key)` | Create/list/delete API keys, one-time plaintext key, metadata-only list, immediate revocation, malformed/unknown IDs, strict body validation |
| `02 Endpoints (User — Bearer)` | List/detail/create/update/soft-delete/rotate-secret, D34 representations, secret omission, SSRF `localhost` block, transport policy, strict bodies, malformed/unknown IDs |
| `03 Events (User — Bearer)` | Object and array payloads, fan-out count, zero matches, event list/detail, strict validation, `415`, malformed JSON, `413` over 1 MiB, query/path errors |
| `04 Deliveries (User — Bearer)` | Delivery list/detail/attempts, status filter, pagination, worker-processed terminal failure, manual retry of a failed delivery, query/path errors |
| `05 Auth boundaries (401 vs 403)` | Missing/invalid credentials, bootstrap key on user routes, user key on admin routes |
| `06 Cleanup` | Deletes the primary endpoint and primary API key created by the run and confirms both are gone/revoked |

## Prerequisites

1. Start PostgreSQL and Redis:

   ```powershell
   docker compose -f Infra/docker-compose.yml up -d --wait
   ```

2. Run migrations and start the API **and worker** (`PROCESS_ROLE=all`, the local default):

   ```powershell
   cd BackEnd
   npm run migrate
   npm run build
   npm start
   ```

   `npm run dev` also works. The worker must be running for the delivery/attempt/retry flow to complete.

3. Provision a target user and copy the returned `user_id`:

   ```powershell
   npm run provision -- --email postman@example.com --name "Postman"
   ```

   Existing users can be reused by looking up their `id` in PostgreSQL; the collection only needs `userId`.

## Environment variables

Import `local.postman_environment.json` and fill in the two empty required values. Never commit a filled copy or a real bootstrap key.

| Variable | Required | Default / source | Purpose |
|----------|----------|-------------------|---------|
| `baseUrl` | Yes | `http://localhost:3000` | API origin |
| `bootstrapKey` | Yes | `BOOTSTRAP_API_KEY` from `BackEnd/.env` | Admin auth (`X-Bootstrap-Key`) |
| `userId` | Yes | `user_id` printed by `npm run provision` | Target user for API-key creation |
| `endpointUrl` | Yes | `https://example.com/webhook` | Public HTTPS endpoint URL used by endpoint create/update; must pass SSRF validation and should return a terminal non-2xx response (example.com returns 404), so the delivery becomes `failed` and the manual retry positive path is exercised |
| `deliveryWaitMs` | No | `5000` | Milliseconds to wait for the worker before asserting the delivery failed; increase on a slow network |
| `userApiKey` | Runtime | Created by the collection | User auth (`Authorization: Bearer ...`) |
| `createdApiKeyId`, `disposableApiKey`, `disposableApiKeyId` | Runtime | Created by the collection | API-key lifecycle tests |
| `endpointId`, `endpointSecret`, `rotatedEndpointSecret`, `disposableEndpointId` | Runtime | Created by the collection | Endpoint/secret lifecycle tests |
| `eventId`, `unmatchedEventId`, `deliveryId`, `retryDeliveryId` | Runtime | Created by the collection | Event/delivery/retry tests |

The collection expects the default `ALLOW_INSECURE_HTTP=false` policy (plain `http` endpoint URLs are rejected) and uses `https://localhost/webhook` for the deterministic SSRF block.

## Run in Postman

1. Import the collection and environment, then select **Webhook Delivery System — Local**.
2. Fill in `bootstrapKey` and `userId`.
3. Run the collection with the Collection Runner in collection order. The collection manages its own runtime IDs and captures IDs/secrets from responses.
4. The final folder deletes the endpoint and API key created by the run; events and delivery history remain persisted (v1 has no event deletion route).

## Run with Newman

Generate a local filled environment (gitignored or outside the repo), then:

```powershell
npx --yes newman@6.2.3 run Postman/webhook-delivery-system.postman_collection.json -e <filled-environment.json>
```

Values can also be supplied without editing the template:

```powershell
npx --yes newman@6.2.3 run Postman/webhook-delivery-system.postman_collection.json `
  -e Postman/local.postman_environment.json `
  --env-var "baseUrl=http://localhost:3000" `
  --env-var "bootstrapKey=<BOOTSTRAP_API_KEY>" `
  --env-var "userId=<USER_UUID>" `
  --env-var "endpointUrl=https://example.com/webhook"
```

## Notes

- The collection-level test script validates the D18 error envelope on every `4xx`/`5xx` response and checks that no stack trace is returned.
- The collection-level pre-request script stops with a clear message if `baseUrl`, `bootstrapKey`, `userId`, or `endpointUrl` is missing.
- The delivery flow intentionally waits for the worker and asserts a terminal `failed` delivery before calling `POST /api/v1/deliveries/:id/retry`; the local stack must include the worker.
- Verified against the local Compose stack with Newman 6.2.3: **81 requests, 135 assertions, 0 failures**.
