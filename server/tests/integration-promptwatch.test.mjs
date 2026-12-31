import test from "node:test";
import assert from "node:assert/strict";
import { promptwatchChoices, visibilityProviders } from "../integrations/visibility.mjs";

const [promptwatch] = visibilityProviders;
const token = "offline-promptwatch-key";
const project = { id: "6ba7b81a-9dad-11d1-80b4-00c04fd430c8", name: "Example", slug: "private-metadata" };
const second = { id: "6ba7b81b-9dad-11d1-80b4-00c04fd430c8", name: "Sandbox" };
const projectKey = { valid: true, keyType: "project", project };
const orgKey = { valid: true, keyType: "organization", availableProjects: [project, second] };
const api = "https://server.promptwatch.com/api/v2/";
const from = "2026-01-01", to = "2026-01-28";

function discovery(...responses) {
  const calls = [];
  async function request(url, options) {
    calls.push({ url, options });
    return responses.shift();
  }
  return { request, calls };
}

test("A Promptwatch project key validates without a project header and returns only the display name", async () => {
  const { request, calls } = discovery({
    ...projectKey, availableProjects: [second], apiKey: { name: token }, organization: { name: token },
  });
  const result = await promptwatchChoices({ token, projectId: second.id }, request);
  assert.deepEqual(result, { keyType: "project", choices: [{ label: "Example", value: "" }] });
  assert.deepEqual(calls, [{
    url: api + "auth/validate", options: { method: "GET", headers: { "X-API-Key": token } },
  }]);
});

test("An organization key offers a choice and uses only the selected project for reporting", async () => {
  const { request, calls } = discovery({ ...orgKey, availableProjects: [project, second, project] }, []);
  const result = await promptwatchChoices({ token }, request);
  assert.deepEqual(result, { keyType: "organization", choices: [
    { value: project.id, label: "Example" }, { value: second.id, label: "Sandbox" },
  ] });
  assert.equal(calls.length, 1);
  await promptwatch.read({ token, projectId: result.choices[1].value }, { request, from, to });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].options.headers, { "X-API-Key": token, "X-Project-Id": second.id });
});

test("Organization validation can omit availableProjects, in which case the list comes from GET /projects", async () => {
  const { request, calls } = discovery({ ...orgKey, availableProjects: null }, { projects: [second] });
  assert.deepEqual(await promptwatchChoices({ token }, request),
    { keyType: "organization", choices: [{ value: second.id, label: "Sandbox" }] });
  assert.deepEqual(calls.map(call => call.url), [api + "auth/validate", api + "projects"]);
  assert.deepEqual(calls[1].options, { method: "GET", headers: { "X-API-Key": token } });
});

test("Identically named projects remain distinguishable in an organization", async () => {
  const { request } = discovery({ ...orgKey, availableProjects: [project, { ...second, name: project.name }] });
  const { choices } = await promptwatchChoices({ token }, request);
  assert.deepEqual(choices.map(item => item.label), ["Example · " + project.id, "Example · " + second.id]);
});

test("Discovery rejects malformed keys locally and fails safely on empty, denied, or malformed responses", async () => {
  const { request, calls } = discovery();
  for (const values of [null, {}, { token: "a\n" + token }])
    await assert.rejects(promptwatchChoices(values, request), { safe: true });
  assert.equal(calls.length, 0);
  for (const response of [
    { valid: false, message: token }, { ...projectKey, keyType: "unknown" },
    { ...projectKey, project: null }, { ...orgKey, availableProjects: [] },
    { ...orgKey, availableProjects: [{ ...project, id: "bad" }] },
    { ...orgKey, availableProjects: [{ ...project, name: token }] },
  ]) {
    const fixture = discovery(response);
    await assert.rejects(promptwatchChoices({ token }, fixture.request),
      error => error.safe && !error.message.includes(token));
    assert.equal(fixture.calls.length, 1);
  }
});

test("Provider failures distinguish authentication, authorization, rate limits and transient failures without leaking upstream text", async () => {
  for (const [failure, message] of [
    [{ status: 401 }, /rejected this key/], [{ status: 403 }, /choose a project/],
    [{ status: 429 }, /request limit/], [{ status: 503 }, /temporarily unavailable/],
    [{ name: "TimeoutError" }, /too long/], [{}, /internet connection/],
  ]) {
    const request = async () => { throw Object.assign(new Error(token), failure); };
    await assert.rejects(promptwatch.read({ token }, { request, from, to }),
      error => error.safe && message.test(error.message) && !error.message.includes(token));
    await assert.rejects(promptwatchChoices({ token }, request),
      error => error.safe && !error.message.includes(token));
  }
});
