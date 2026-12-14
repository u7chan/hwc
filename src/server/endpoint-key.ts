import { isAbsolute } from "node:path";
import { createEndpointsFiles, readEndpointKey } from "./endpoints";

// Claude Code の apiKeyHelper として起動され、接続先のキーを標準出力へ書く。失敗の理由にも、キーと
// 保存ファイルの中身は載せない（docs/adr/model-endpoints.md）。
const [root, endpointId, url] = process.argv.slice(2);

function readKey(): string | null {
  if (root === undefined || !isAbsolute(root) || endpointId === undefined || url === undefined) {
    return null;
  }
  try {
    return readEndpointKey(createEndpointsFiles(root), endpointId, url);
  } catch {
    return null;
  }
}

const key = readKey();
if (key === null) {
  process.stderr.write(
    "hwc: the API key for this endpoint is not available. Check the endpoint in hwc settings.\n",
  );
  process.exitCode = 1;
} else {
  process.stdout.write(key);
}
