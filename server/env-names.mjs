// Imported first by the server. The code reads every setting as ABRACADABRA_NAME. A machine from before the
// rename may still say the older name: it is taken over here, before any other file looks (see server/setup.mjs).
import { aliasEnv } from "./setup.mjs";

aliasEnv(process.env);
