import { runEventSuite } from "./suite";

// Read by the browser page and by Node.
Object.assign(globalThis, { result: runEventSuite() });
