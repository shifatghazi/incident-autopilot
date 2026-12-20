import { redirect } from 'next/navigation';
import { LiveConsole } from './LiveConsole';

/**
 * Live console: break the running system and approve the agent's fixes.
 * Only available when the dashboard runs locally next to the agent
 * (NEXT_PUBLIC_AGENT_URL set). On the hosted site it sends visitors to the replay.
 */
export default function Live() {
  const agentUrl = process.env.NEXT_PUBLIC_AGENT_URL;
  if (!agentUrl) redirect('/replay');
  return (
    <>
      <h1>Live console</h1>
      <p className="lede">Watch the system, break it, and approve or reject the agent&apos;s proposed fix in real time.</p>
      <LiveConsole agentUrl={agentUrl} />
    </>
  );
}
