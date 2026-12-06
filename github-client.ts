import { spawnSync } from "node:child_process";

export type Repository = {
  name: string;
  databaseId: number;
  viewerPermission: string;
  isArchived: boolean;
  isDisabled: boolean;
  isFork: boolean;
  dependabot: { __typename: string } | null;
};

export type Change = { description: string; apply: () => void };
export type Plan = { changes: Change[]; notes: string[] };

export function github<T>(args: string[], body?: object): T {
  const result = spawnSync("gh", ["api", "--hostname", "github.com", ...args], {
    encoding: "utf8",
    input: body === undefined ? undefined : JSON.stringify(body),
    timeout: 30_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${args[0]}: ${result.stderr.trim() || `gh exited with status ${result.status}`}`,
    );
  }
  return (result.stdout.trim() ? JSON.parse(result.stdout) : undefined) as T;
}

export function list<T>(endpoint: string): T[] {
  return github<T[][]>([endpoint, "--paginate", "--slurp"]).flat();
}

export function send<T = unknown>(
  method: "PATCH" | "POST" | "PUT" | "DELETE",
  endpoint: string,
  body?: object,
): T {
  return github<T>(
    [endpoint, "--method", method, ...(body === undefined ? [] : ["--input", "-"])],
    body,
  );
}

export function listRepositories(organization: string): Repository[] {
  type Page = { data: { organization: { repositories: { nodes: Repository[] } } } };
  const pages = github<Page[]>([
    "graphql",
    "--paginate",
    "--slurp",
    "-f",
    `organization=${organization}`,
    "-f",
    `query=
    query($organization: String!, $endCursor: String) {
      organization(login: $organization) {
        repositories(first: 100, after: $endCursor) {
          nodes {
            name databaseId viewerPermission isArchived isDisabled isFork
            dependabot: object(expression: "HEAD:.github/dependabot.yml") { __typename }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  `,
  ]);
  return pages.flatMap((page) => page.data.organization.repositories.nodes);
}

/**
 * True when `actual` already satisfies `desired`. Extra keys GitHub adds to
 * objects are ignored, and arrays are compared without regard to order.
 */
export function matches(desired: unknown, actual: unknown): boolean {
  if (Array.isArray(desired)) {
    if (!Array.isArray(actual) || actual.length !== desired.length) return false;
    const sortedActual = sorted(actual);
    return sorted(desired).every((item, index) => matches(item, sortedActual[index]));
  }
  if (desired !== null && typeof desired === "object") {
    if (actual === null || typeof actual !== "object") return false;
    return Object.entries(desired).every(([key, value]) =>
      matches(value, (actual as Record<string, unknown>)[key]),
    );
  }
  return desired === actual;
}

function sorted(items: unknown[]): unknown[] {
  const key = (item: unknown) =>
    item !== null && typeof item === "object" && "type" in item
      ? String(item.type)
      : JSON.stringify(item);
  return [...items].sort((left, right) => key(left).localeCompare(key(right)));
}
