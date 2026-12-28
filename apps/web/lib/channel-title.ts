import type { ChannelSummary } from '@chat/shared';

/** A DM has no name. Its title is whoever else is in it, resolved per reader. */
export const channelTitle = ({
  name,
  counterparts,
}: Pick<ChannelSummary, 'name' | 'counterparts'>): string =>
  name ?? (counterparts.map((person) => person.name).join(', ') || 'Direct message');
