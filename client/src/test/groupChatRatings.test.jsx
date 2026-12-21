import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { vi } from 'vitest';
import GroupDetail from '../pages/GroupDetail.jsx';
import GroupChat from '../components/GroupChat.jsx';
import RatePeople from '../components/RatePeople.jsx';

const listeners = new Set();
const watchGroup = vi.fn(() => () => {});
vi.mock('../lib/realtime.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, connect: vi.fn(), onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, watchGroup: (...a) => watchGroup(...a), watchTrip: vi.fn(() => () => {}) };
});
vi.mock('../lib/api.js', () => ({ api: { group: vi.fn(), groupMessages: vi.fn(), sendGroupMessage: vi.fn(), ratingPeople: vi.fn(), rate: vi.fn() } }));
import { api } from '../lib/api.js';

const push = (e) => act(async () => { for (const fn of listeners) fn(e); });
const me = { id: 'me', email: 'me@rutgers.edu' };
const group = {
  id: 'g1', meetingSpot: 'Busch Student Center', destination: 'Newark Penn Station', status: 'open', maxCapacity: 4,
  departureTime: new Date(Date.now() + 3600_000).toISOString(),
  members: [{ userId: 'me', displayName: 'Me', role: 'leader' }, { userId: 'zen', displayName: 'Zen', role: 'member' }],
};

beforeEach(() => { listeners.clear(); watchGroup.mockClear(); Object.values(api).forEach((f) => f.mockReset()); });

describe('group page, live', () => {
  const renderPage = () => render(<MemoryRouter initialEntries={['/groups/g1']}><Routes><Route path="/groups/:id" element={<GroupDetail user={me} />} /></Routes></MemoryRouter>);

  it('watches the group and reloads when someone joins', async () => {
    api.groupMessages.mockResolvedValue([]);
    api.ratingPeople.mockResolvedValue({ canRate: false, people: [] });
    api.group.mockResolvedValueOnce(group).mockResolvedValue({ ...group, members: [...group.members, { userId: 'ana', displayName: 'Ana', role: 'member' }] });
    renderPage();
    expect(await screen.findByText('2 / 4')).toBeInTheDocument();
    await waitFor(() => expect(watchGroup).toHaveBeenCalledWith('g1'));
    await push({ channel: 'group', type: 'group_joined', groupId: 'g1', by: 'Ana' });
    expect(await screen.findByText('3 / 4')).toBeInTheDocument();
    expect(screen.getByText('Ana joined your group.')).toBeInTheDocument();
  });

  it('ignores events for other groups', async () => {
    api.groupMessages.mockResolvedValue([]);
    api.ratingPeople.mockResolvedValue({ canRate: false, people: [] });
    api.group.mockResolvedValue(group);
    renderPage();
    await screen.findByText('2 / 4');
    const calls = api.group.mock.calls.length;
    await push({ channel: 'group', type: 'group_joined', groupId: 'other', by: 'Ana' });
    expect(api.group.mock.calls.length).toBe(calls);
  });
});

describe('group chat', () => {
  it('shows history, sends a message and shows it once', async () => {
    api.groupMessages.mockResolvedValue([{ id: 'm1', userId: 'zen', displayName: 'Zen', text: 'See you at the doors', createdAt: new Date().toISOString() }]);
    api.sendGroupMessage.mockResolvedValue({ id: 'm2', userId: 'me', displayName: 'Me', text: 'On my way', createdAt: new Date().toISOString() });
    render(<GroupChat groupId="g1" user={me} />);
    expect(await screen.findByText('See you at the doors')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Message'), 'On my way');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(api.sendGroupMessage).toHaveBeenCalledWith('g1', 'On my way');
    expect(await screen.findByText('On my way')).toBeInTheDocument();
    // the live copy of our own message must not double up
    await push({ channel: 'group', type: 'group_message', groupId: 'g1', message: { id: 'm2', userId: 'me', displayName: 'Me', text: 'On my way', createdAt: new Date().toISOString() } });
    expect(screen.getAllByText('On my way')).toHaveLength(1);
  });

  it('shows messages from others as they arrive', async () => {
    api.groupMessages.mockResolvedValue([]);
    render(<GroupChat groupId="g1" user={me} />);
    expect(await screen.findByText(/No messages yet/)).toBeInTheDocument();
    await push({ channel: 'group', type: 'group_message', groupId: 'g1', message: { id: 'm9', userId: 'zen', displayName: 'Zen', text: 'Running 2 min late', createdAt: new Date().toISOString() } });
    expect(await screen.findByText('Running 2 min late')).toBeInTheDocument();
  });

  it('does not send blank messages and shows a server error', async () => {
    api.groupMessages.mockResolvedValue([]);
    api.sendGroupMessage.mockRejectedValue(new Error('You are not a member of this group'));
    render(<GroupChat groupId="g1" user={me} />);
    await screen.findByText(/No messages yet/);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Message'), 'hi');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not a member');
  });
});

describe('rating the people you rode with', () => {
  it('stays hidden until the ride has left', async () => {
    api.ratingPeople.mockResolvedValue({ canRate: false, people: [{ userId: 'zen', displayName: 'Zen', stars: null, comment: '' }] });
    const { container } = render(<RatePeople contextType="trip" contextId="t1" />);
    await waitFor(() => expect(api.ratingPeople).toHaveBeenCalledWith('trip', 't1'));
    expect(container).toBeEmptyDOMElement();
  });

  it('lets you pick stars and saves them', async () => {
    api.ratingPeople.mockResolvedValue({ canRate: true, people: [{ userId: 'zen', displayName: 'Zen', stars: null, comment: '' }] });
    api.rate.mockResolvedValue({ ok: true });
    render(<RatePeople contextType="group" contextId="g1" />);
    const select = await screen.findByLabelText('Zen');
    const save = screen.getByRole('button', { name: 'Save rating' });
    expect(save).toBeDisabled();
    await userEvent.selectOptions(select, '4');
    await userEvent.click(save);
    expect(api.rate).toHaveBeenCalledWith({ userId: 'zen', contextType: 'group', contextId: 'g1', stars: 4 });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('shows the server message when a rating is refused', async () => {
    api.ratingPeople.mockResolvedValue({ canRate: true, people: [{ userId: 'zen', displayName: 'Zen', stars: 2, comment: '' }] });
    api.rate.mockRejectedValue(new Error('You can only rate people you rode with'));
    render(<RatePeople contextType="trip" contextId="t1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Save rating' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('only rate people');
  });
});
