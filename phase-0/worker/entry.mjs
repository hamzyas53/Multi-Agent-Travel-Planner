import { handle, PATH } from "./handler.mjs";

// Replace with the exact approved browser origin before a hosted mock test.
const origin = "http://127.0.0.1:4173";
const route = async ({ request }) => handle(request, {
  origin,
  kv: me.puter.kv,
  mockInference: async () => {},
});

router.post(PATH, route);
router.options(PATH, route);
