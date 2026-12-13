// All communication with the WorkCanvas backend goes through this file.
// Every function returns the parsed JSON, or throws an ApiError whose
// `message` is safe and readable enough to show directly to the user.

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// FastAPI sends errors as {"detail": "text"} or, for invalid input (422),
// {"detail": [{"loc": [...], "msg": "..."}, ...]}. Turn both into one sentence.
function errorMessage(body, status) {
  const detail = body && body.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail
      .map((d) => {
        const field = (d.loc || []).filter((p) => p !== "body").join(" → ");
        return field ? `${field}: ${d.msg}` : d.msg;
      })
      .join("; ");
  }
  if (status >= 500) return "The server had a problem. Please try again.";
  return `Request failed (HTTP ${status}).`;
}

async function request(method, path, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new ApiError("Can't reach the WorkCanvas server. Is it running?", 0);
  }

  if (response.status === 204) return null;

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON response (rare): fall through with data = null.
  }
  if (!response.ok) throw new ApiError(errorMessage(data, response.status), response.status);
  return data;
}

export const api = {
  health: () => request("GET", "/api/health"),

  listWorkflows: () => request("GET", "/api/workflows"),
  getWorkflow: (id) => request("GET", `/api/workflows/${encodeURIComponent(id)}`),
  createWorkflow: (workflow) => request("POST", "/api/workflows", workflow),
  updateWorkflow: (id, changes) => request("PUT", `/api/workflows/${encodeURIComponent(id)}`, changes),
  deleteWorkflow: (id) => request("DELETE", `/api/workflows/${encodeURIComponent(id)}`),

  generate: (description) => request("POST", "/api/workflows/generate", { description }),
  explain: (workflow) => request("POST", "/api/workflows/explain", workflow),
  validate: (graph) => request("POST", "/api/workflows/validate", graph),
  layout: (graph) => request("POST", "/api/workflows/layout", graph),
  document: (workflow) => request("POST", "/api/workflows/document", workflow),
};
