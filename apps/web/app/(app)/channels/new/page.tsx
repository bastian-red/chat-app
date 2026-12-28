import type { Metadata } from 'next';

import { ChannelForm } from '../../../../components/channel-form';

export const metadata: Metadata = { title: 'New channel' };

export default function NewChannelPage() {
  return (
    <div className="stack page-form">
      <h1 className="panel-title">New channel</h1>
      <ChannelForm />
    </div>
  );
}
