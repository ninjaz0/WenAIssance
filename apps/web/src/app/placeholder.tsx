import { Panel } from "@wenaissance/ui";
import { useParams } from "react-router";
const tasks = {
  A: ["@llzchff", "A-recognize-analyze"],
  B: ["@ninjaz0", "B-wenpu-create"],
  C: ["@llllllgc", "C-garment-card"],
};
export function Placeholder({
  title,
  owner,
}: {
  title: string;
  owner: keyof typeof tasks;
}) {
  const [account, task] = tasks[owner];
  const params = useParams();
  return (
    <Panel>
      <p className="text-sm">开发占位页</p>
      <h1 className="my-5 text-4xl font-semibold">{title}</h1>
      <div className="space-y-2">
        <p>
          负责人　{owner} · {account}
        </p>
        <p>
          任务书　<code>docs/tasks/{task}.md</code>
        </p>
        {Object.entries(params).map(([key, value]) => (
          <p key={key}>
            {key}　<code>{value}</code>
          </p>
        ))}
      </div>
    </Panel>
  );
}
