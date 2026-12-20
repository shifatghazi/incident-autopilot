import { LiveConsole } from './LiveConsole';

export default function Live() {
  const agentUrl = process.env.NEXT_PUBLIC_AGENT_URL;
  return (
    <>
      <h1>Live console</h1>
      <p className="lede">Watch the system, break it, and approve or reject the agent&apos;s proposed fix in real time.</p>
      {agentUrl ? (
        <LiveConsole agentUrl={agentUrl} />
      ) : (
        <>
          <div className="callout" style={{ marginTop: 24 }}>
            Live mode needs the agent running next to the shop, so it works when you run the project locally. This hosted copy shows recorded benchmark runs and incidents instead.
          </div>
          <h2>Run it locally</h2>
          <pre className="code">{`git clone <this repo> && cd incident-autopilot
npm install
npm run stack -- --agent            # shop + collector + platform + agent
NEXT_PUBLIC_AGENT_URL=http://localhost:4200 npm run dashboard
# open http://localhost:3000/live, click a scenario, then approve the fix`}</pre>
        </>
      )}
    </>
  );
}
