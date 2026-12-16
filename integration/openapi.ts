import { writeFile } from 'node:fs/promises';
import { buildPlanner, previewPlanner } from '@trip/planner';
import { buildCommunity } from '@trip/ugc';
import { exampleSnapshot } from '@trip/contracts';

const services = {
  planner: await buildPlanner(previewPlanner()),
  ugc: await buildCommunity(async () => exampleSnapshot),
};
for (const [name, api] of Object.entries(services)) {
  const json = JSON.stringify(api.swagger(), null, 2) + '\n';
  await writeFile(new URL('../docs/' + name + '.openapi.json', import.meta.url), json);
  await api.close();
}
console.log('已从接口定义导出两份 OpenAPI 文档');
