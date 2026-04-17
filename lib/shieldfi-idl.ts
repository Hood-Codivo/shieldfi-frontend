import { Buffer } from "buffer";
import { PublicKey } from "@solana/web3.js";

const IDL_PROGRAM_ID = "Cf66Hc7JDGXjsnUyG4T2P1WL2RAGaMTXDPSRn2xUfFPK";

export const SHIELDFI_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_SHIELDFI_PROGRAM_ID ?? IDL_PROGRAM_ID,
);

export const SHIELDFI_ACCOUNT_DISCRIMINATORS = {
  liquidityPosition: Buffer.from([153, 56, 106, 34, 55, 42, 113, 176]),
  shieldPolicy: Buffer.from([92, 235, 68, 199, 141, 244, 8, 144]),
  treasuryVault: Buffer.from([86, 102, 19, 109, 56, 58, 144, 81]),
} as const;

export const SHIELDFI_INSTRUCTION_DISCRIMINATORS = {
  buyProtection: Buffer.from([187, 253, 20, 83, 31, 188, 124, 156]),
  claimFundedTreasury: Buffer.from([226, 30, 165, 123, 169, 244, 166, 250]),
  deployYield: Buffer.from([127, 139, 43, 64, 236, 8, 249, 240]),
  depositLiquidity: Buffer.from([245, 99, 59, 25, 151, 71, 233, 249]),
  executeYieldCpi: Buffer.from([139, 3, 114, 184, 69, 58, 10, 176]),
  initializeTreasury: Buffer.from([124, 186, 211, 195, 85, 165, 129, 166]),
  migrateTreasury: Buffer.from([13, 5, 40, 102, 230, 124, 105, 118]),
  recallYield: Buffer.from([158, 101, 127, 27, 131, 198, 78, 187]),
  registerYieldVenue: Buffer.from([219, 232, 136, 89, 166, 150, 128, 132]),
  settlePolicy: Buffer.from([180, 234, 21, 174, 50, 214, 91, 113]),
  withdrawLiquidity: Buffer.from([149, 158, 33, 185, 47, 243, 253, 31]),
  withdrawProtocolFees: Buffer.from([11, 68, 165, 98, 18, 208, 134, 73]),
} as const;
