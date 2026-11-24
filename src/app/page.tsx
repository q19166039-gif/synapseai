export default function HomePage() {
  const sections = [
    { title: "技术文章", desc: "工程实践、排错记录与架构笔记。" },
    { title: "系列课程", desc: "按主题串联的进阶路线。" },
    { title: "交互测验", desc: "文章内嵌选择题，即时判分与解析（后续阶段）。" },
  ];

  return (
    <div className="py-14">
      <p className="text-xs font-medium uppercase tracking-widest text-[color:var(--muted)]">Phase 1 · Skeleton</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">SynapseAI 2.0</h1>
      <p className="mt-4 max-w-2xl text-sm leading-7 text-[color:var(--muted)]">
        个人技术知识库。当前处于第一阶段：基础架构与部署闭环已就绪，文章、课程与测验功能将在后续阶段开放。
      </p>

      <ul className="mt-10 grid gap-4 sm:grid-cols-3">
        {sections.map((s) => (
          <li key={s.title} className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="text-sm font-semibold">{s.title}</h2>
            <p className="mt-2 text-xs leading-6 text-[color:var(--muted)]">{s.desc}</p>
          </li>
        ))}
      </ul>

      <div className="mt-10 flex items-center gap-3 text-xs text-[color:var(--muted)]">
        <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
        服务运行中 · 健康检查 <code className="rounded bg-[color:var(--card)] px-1.5 py-0.5">/api/healthz</code>
      </div>
    </div>
  );
}
