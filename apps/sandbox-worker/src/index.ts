import { handleSandboxRequest, type SandboxEnv } from './handler.js';

export default {
  fetch(request: Request, env: SandboxEnv): Promise<Response> {
    return handleSandboxRequest(request, env);
  },
};
