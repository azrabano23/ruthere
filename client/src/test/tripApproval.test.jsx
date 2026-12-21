import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { vi } from 'vitest';
import TripDetail from '../pages/TripDetail.jsx';

vi.mock('../lib/api.js', () => ({ api: { trip: vi.fn(), requestSeat: vi.fn(), giveUpSeat: vi.fn(), acceptRider: vi.fn(), declineRider: vi.fn(), finishTrip: vi.fn(), ratingPeople: vi.fn().mockResolvedValue({ canRate: false, people: [] }), safetyResources: vi.fn().mockResolvedValue([]), updateMe: vi.fn(), reportReasons: vi.fn().mockResolvedValue({}), report: vi.fn(), block: vi.fn() } }));
vi.mock('../lib/realtime.js', () => ({ onEvent: () => () => {}, watchTrip: () => () => {}, watchGroup: () => () => {}, connect: () => {}, describeEvent: () => null }));
vi.mock('../components/PickupMap.jsx', () => ({ default: () => null }));
import { api } from '../lib/api.js';

const future = new Date(Date.now() + 3600_000).toISOString();
const past = new Date(Date.now() - 3600_000).toISOString();
const base = { id: 't1', posterId: 'driver', posterName: 'Dana', origin: { label: 'Hill Center' }, destination: { label: 'NB Train Station' }, departsAt: future, seats: 2, seatsLeft: 1, joined: false, pricePerSeatCents: 600, notes: '', posterRating: { count: 0, average: null } };
const rider = { id: 'rider', email: 'r@rutgers.edu', emergencyContactPhone: null };
const driver = { id: 'driver', email: 'd@rutgers.edu' };
const renderDetail = (user) => render(<MemoryRouter initialEntries={['/trips/t1']}><Routes><Route path="/trips/:id" element={<TripDetail user={user} onUserChange={vi.fn()} />} /></Routes></MemoryRouter>);
beforeEach(() => Object.values(api).forEach((f) => f.mockReset?.()));
beforeEach(() => { api.ratingPeople.mockResolvedValue({ canRate: false, people: [] }); api.safetyResources.mockResolvedValue([]); api.reportReasons.mockResolvedValue({}); });

describe('trip page: driver rating', () => {
  it('shows the driver\'s average once they have ratings, and nothing before', async () => {
    api.trip.mockResolvedValue({ ...base, posterRating: { count: 3, average: 4.5 } });
    renderDetail(rider);
    expect(await screen.findByTestId('driver-rating')).toHaveTextContent('4.5 (3)');
  });
  it('shows no rating line for a new driver', async () => {
    api.trip.mockResolvedValue(base);
    renderDetail(rider);
    await screen.findByText(/request a seat/i);
    expect(screen.queryByTestId('driver-rating')).toBeNull();
  });
});

describe('trip page: driver approval', () => {
  it('tells a rider their request is waiting for the driver', async () => {
    api.trip.mockResolvedValueOnce(base).mockResolvedValue({ ...base, joined: true, myStatus: 'pending', seatsLeft: 0 });
    api.requestSeat.mockResolvedValue({ ok: true, seatsLeft: 0, status: 'pending' });
    renderDetail(rider);
    await userEvent.click(await screen.findByRole('button', { name: /request a seat/i }));
    expect(await screen.findByText(/waiting for the driver to accept/i)).toBeInTheDocument();
    expect(screen.getByText(/request sent/i)).toBeInTheDocument();
  });

  it('shows the driver pending requests and sends their answer', async () => {
    const pending = { ...base, seatPayments: [{ riderId: 'r1', name: 'Rae', status: 'unpaid', seatStatus: 'pending' }, { riderId: 'r2', name: 'Ray', status: 'unpaid', seatStatus: 'confirmed' }] };
    api.trip.mockResolvedValue(pending);
    api.acceptRider.mockResolvedValue({ ok: true });
    api.declineRider.mockResolvedValue({ ok: true });
    renderDetail(driver);
    expect(await screen.findByText('Seat requests')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(1);   // Ray is already confirmed
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(api.acceptRider).toHaveBeenCalledWith('t1', 'r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(api.declineRider).toHaveBeenCalledWith('t1', 'r1');
  });
});

describe('trip page: finishing a ride', () => {
  it('offers the driver "Mark ride finished" only after departure', async () => {
    api.trip.mockResolvedValue(base);
    renderDetail(driver);
    await screen.findByText(/manage in my trips/i);
    expect(screen.queryByRole('button', { name: /mark ride finished/i })).toBeNull();
  });
  it('finishes the ride and then shows it as finished', async () => {
    api.trip.mockResolvedValueOnce({ ...base, departsAt: past }).mockResolvedValue({ ...base, departsAt: past, finishedAt: new Date().toISOString() });
    api.finishTrip.mockResolvedValue({ ok: true });
    renderDetail(driver);
    await userEvent.click(await screen.findByRole('button', { name: /mark ride finished/i }));
    expect(api.finishTrip).toHaveBeenCalledWith('t1');
    expect(await screen.findByText('Ride finished.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark ride finished/i })).toBeNull();
  });
  it('tells riders the driver finished the ride', async () => {
    api.trip.mockResolvedValue({ ...base, departsAt: past, joined: true, myStatus: 'confirmed', finishedAt: new Date().toISOString() });
    renderDetail(rider);
    expect(await screen.findByText(/driver marked this ride finished/i)).toBeInTheDocument();
  });
});
