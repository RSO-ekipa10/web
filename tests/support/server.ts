import { setupServer } from "msw/node";

/** The mock API of every test; a test adds its handlers with server.use(...), and they are gone after it. */
export const server = setupServer();
