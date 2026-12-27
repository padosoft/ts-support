import { runSuite } from "./suite";

// Read by Node, which gets the server's address in the source that is piped in.
Object.assign(globalThis, { runSuite });
