import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import Admin from '../pages/Admin.jsx';
import Profile from '../pages/Profile.jsx';
import Groups from '../pages/Groups.jsx';

vi.mock('../lib/api.js', () => ({ api: { adminReports: vi.fn(), dismissReport: vi.fn(), suspendReported: vi.fn(), pickupSpots: vi.fn(), addPickupSpot: vi.fn(), removePickupSpot: vi.fn(), ratingSummary: vi.fn(), matchGroup: vi.fn(), createGroup: vi.fn(), groups: vi.fn(), myStanding: vi.fn(), updateMe: vi.fn() } }));
import { api } from '../lib/api.js';
beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); vi.spyOn(window, 'confirm').mockReturnValue(true); });

const report = { id: 'r1', reasonLabel: 'Unsafe driving or behavior', details: 'Ran a red light', reporter: { name: 'Rae', email: 'rae@r.edu' }, reported: { name: 'Dana', email: 'dana@r.edu' } };

describe('admin page', () => {
  beforeEach(() => api.pickupSpots.mockResolvedValue([{ id: 'bsc', label: 'Busch Student Center', campus: 'Busch', lat: 1, lng: 2 }]));

  it('lists open reports and dismisses one', async () => {
    api.adminReports.mockResolvedValueOnce({ reports: [report] }).mockResolvedValue({ reports: [] });
    api.dismissReport.mockResolvedValue({});
    render(<Admin />);
    expect(await screen.findByText(/Ran a red light/)).toBeInTheDocument();
    expect(screen.getByText(/Dana/, { selector: 'strong' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(api.dismissReport).toHaveBeenCalledWith('r1');
    expect(await screen.findByText(/no open reports/i)).toBeInTheDocument();
  });

  it('suspends only after the admin confirms', async () => {
    api.adminReports.mockResolvedValue({ reports: [report] });
    api.suspendReported.mockResolvedValue({});
    window.confirm.mockReturnValueOnce(false);
    render(<Admin />);
    const button = await screen.findByRole('button', { name: /suspend for a week/i });
    await userEvent.click(button);
    expect(api.suspendReported).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(api.suspendReported).toHaveBeenCalledWith('r1');
  });

  it('shows an error when the reports can not be loaded', async () => {
    api.adminReports.mockRejectedValue(new Error('Admins only'));
    render(<Admin />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Admins only');
  });

  it('adds and removes a pickup spot', async () => {
    api.adminReports.mockResolvedValue({ reports: [] });
    api.addPickupSpot.mockResolvedValue({});
    api.removePickupSpot.mockResolvedValue({});
    render(<Admin />);
    expect(await screen.findByText('Busch Student Center')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Name'), 'Rec Center');
    await userEvent.type(screen.getByLabelText('Campus'), 'Livingston');
    await userEvent.type(screen.getByLabelText('Latitude'), '40.52');
    await userEvent.type(screen.getByLabelText('Longitude'), '-74.43');
    await userEvent.click(screen.getByRole('button', { name: 'Add spot' }));
    expect(api.addPickupSpot).toHaveBeenCalledWith({ label: 'Rec Center', campus: 'Livingston', lat: 40.52, lng: -74.43 });
    await userEvent.click(screen.getByRole('button', { name: 'Remove Busch Student Center' }));
    expect(api.removePickupSpot).toHaveBeenCalledWith('bsc');
  });
});

describe('profile rating', () => {
  const user = { id: 'me', email: 'me@rutgers.edu', displayName: 'Me', paymentHandle: 'me' };
  it('shows my average from other riders', async () => {
    api.ratingSummary.mockResolvedValue({ count: 2, average: 4.5 });
    api.myStanding.mockResolvedValue({ strikes: 0, strikeLimit: 3, suspendedUntil: null, blocked: [] });
    render(<Profile user={user} onUserChange={vi.fn()} />);
    expect(await screen.findByTestId('my-rating')).toHaveTextContent('★ 4.5 from 2 ratings');
  });
  it('says there are none yet', async () => {
    api.ratingSummary.mockResolvedValue({ count: 0, average: null });
    api.myStanding.mockResolvedValue({ strikes: 0, strikeLimit: 3, suspendedUntil: null, blocked: [] });
    render(<Profile user={user} onUserChange={vi.fn()} />);
    expect(await screen.findByTestId('my-rating')).toHaveTextContent('No ratings yet');
  });
});

describe('"Find me a group"', () => {
  function Where() { return <p data-testid="where">{useLocation().pathname}</p>; }
  const renderGroups = () => render(<MemoryRouter initialEntries={['/groups']}><Routes><Route path="/groups" element={<Groups />} /><Route path="/groups/:id" element={<Where />} /></Routes></MemoryRouter>);
  async function fill() {
    await userEvent.type(await screen.findByLabelText(/meeting spot/i), 'Busch Student Center');
    await userEvent.type(screen.getByLabelText(/destination/i), 'Newark Airport');
    await userEvent.type(screen.getByLabelText(/departure time/i), '2030-01-01T10:00');
  }
  beforeEach(() => api.groups.mockResolvedValue([]));

  it('sends the form to the matcher and opens the group it returns', async () => {
    api.matchGroup.mockResolvedValue({ matched: true, group: { id: 'g9' } });
    renderGroups();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Find me a group' }));
    expect(api.matchGroup).toHaveBeenCalledWith({ meetingSpot: 'Busch Student Center', destination: 'Newark Airport', departsAt: '2030-01-01T10:00' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/groups/g9'));
  });
  it('asks for the missing details instead of calling the server', async () => {
    renderGroups();
    await userEvent.click(await screen.findByRole('button', { name: 'Find me a group' }));
    expect(api.matchGroup).not.toHaveBeenCalled();
    expect(screen.getByText(/fill in the meeting spot/i)).toBeInTheDocument();
  });
  it('shows a suspended rider why they can not be matched', async () => {
    api.matchGroup.mockRejectedValue(new Error("Your account can't request rides until Mon"));
    renderGroups();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Find me a group' }));
    expect(await screen.findByText(/can't request rides/i)).toBeInTheDocument();
  });
});
