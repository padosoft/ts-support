// A Worker cannot resolve a name or choose the address it connects to.
const OWN = ["example.com"];

export const checkWorkerTarget = ({ hostname, port }: URL): boolean =>
	port === "" &&
	hostname.includes(".") &&
	// No address written as numbers, and no name for inside use.
	!/^\[|^[0-9.]+$|\.(?:internal|local|localhost|home\.arpa)$/u.test(hostname) &&
	!OWN.some((own) => hostname === own || hostname.endsWith(`.${own}`));
