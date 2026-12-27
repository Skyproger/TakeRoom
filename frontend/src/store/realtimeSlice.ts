import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ConnectionStatus } from '../api/realtime';

interface RealtimeState {
  status: ConnectionStatus;
  hasConnected: boolean;
  reconnectVersion: number;
}

const initialState: RealtimeState = {
  status: 'connecting',
  hasConnected: false,
  reconnectVersion: 0,
};

const realtimeSlice = createSlice({
  name: 'realtime',
  initialState,
  reducers: {
    setStatus(state, action: PayloadAction<ConnectionStatus>) {
      if (action.payload === 'open' && state.status !== 'open') {
        if (state.hasConnected) state.reconnectVersion += 1;
        state.hasConnected = true;
      }
      state.status = action.payload;
    },
  },
});

export const { setStatus } = realtimeSlice.actions;
export default realtimeSlice.reducer;
