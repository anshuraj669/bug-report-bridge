// Help center panel: the customer sees where the fix for their request is.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, { ProgressTracker, SectionMessage, Stack, Strong, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const [data, setData] = useState(null);

  useEffect(() => {
    invoke('getPortalStatus')
      .then((res) => setData(res?.ok ? res.data : { enabled: false }))
      .catch(() => setData({ enabled: false }));
  }, []);

  // Nothing to show: keep the request page clean.
  if (!data || !data.enabled || !data.escalated) return null;

  const items = data.steps.map((label, i) => ({
    id: String(i),
    label,
    percentageComplete: i < data.step ? 100 : 0,
    status: i < data.step ? 'visited' : i === data.step ? 'current' : 'unvisited',
  }));

  return (
    <Stack space="space.150">
      <ProgressTracker items={items} />
      <SectionMessage appearance={data.step === 4 ? 'success' : 'information'} title={data.stage}>
        <Stack space="space.075">
          <Text>{data.message}</Text>
          {data.whatChanged && (
            <Text>
              <Strong>What changed:</Strong> {data.whatChanged}
            </Text>
          )}
          {data.othersAffected && <Text>{data.othersAffected}</Text>}
          {data.updatedAt && <Text size="small">{`Last update: ${new Date(data.updatedAt).toLocaleDateString()}`}</Text>}
        </Stack>
      </SectionMessage>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
