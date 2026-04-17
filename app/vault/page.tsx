"use client";

import { type ReactNode, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  ArrowRightLeft,
  Coins,
  Database,
  KeyRound,
  Landmark,
  LockKeyhole,
  ShieldCheck,
  TrendingUp,
  WalletCards,
} from "lucide-react";
import { toast } from "sonner";

import { StatCard } from "@/components/stat-card";
import { VaultPerformance } from "@/components/vault-performance";
import { usePollingQuery } from "@/hooks/use-polling-query";
import { api } from "@/lib/api";
import { EMPTY_VAULT } from "@/lib/empty-state";
import { formatSol, shortAddress } from "@/lib/format";
import {
  buildTreasuryTransferTransaction,
  buildDepositLiquidityTransaction,
  buildDeployYieldTransaction,
  buildRecallYieldTransaction,
  buildWithdrawLiquidityTransaction,
  deriveLiquidityPositionAddress,
  deriveProtocolFeeVaultAddress,
  deriveYieldStateAddress,
  getConfiguredTreasuryWallet,
  getSimulationErrorMessage,
  getTreasuryAddress,
  isTreasuryVaultReady,
} from "@/lib/shieldfi-client";
import { SHIELDFI_PROGRAM_ID } from "@/lib/shieldfi-idl";

function AddressDetail({
  label,
  value,
  helper,
}: {
  label: string;
  value: string;
  helper: string;
}) {
  return (
    <div className="address-detail-card">
      <span>{label}</span>
      <code title={value}>{value}</code>
      <p>{helper}</p>
    </div>
  );
}

function FlowCard({
  icon,
  label,
  destination,
  status,
  helper,
}: {
  icon: ReactNode;
  label: string;
  destination: string;
  status: string;
  helper: string;
}) {
  return (
    <div className="flow-card">
      <div className="flow-card-icon" aria-hidden="true">
        {icon}
      </div>
      <div>
        <span>{label}</span>
        <strong>{destination}</strong>
        <small>{status}</small>
        <p>{helper}</p>
      </div>
    </div>
  );
}

export default function VaultPage() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const walletAddress = wallet.publicKey?.toBase58();
  const {
    data: vault,
    refetch: refetchVault
  } = usePollingQuery(
    () => api.getVault(),
    EMPTY_VAULT,
    15000
  );
  const {
    data: position,
    refetch: refetchPosition
  } = usePollingQuery(
    () => api.getVaultPosition(walletAddress),
    null,
    15000,
    [walletAddress]
  );
  const [depositAmount, setDepositAmount] = useState(5);
  const [withdrawAmount, setWithdrawAmount] = useState(2);
  const [yieldDeployAmount, setYieldDeployAmount] = useState(25);
  const [yieldRecallAmount, setYieldRecallAmount] = useState(10);
  const [yieldProvider, setYieldProvider] = useState("kamino");
  const [yieldVaultAddress, setYieldVaultAddress] = useState("");
  const [isDepositing, setIsDepositing] = useState(false);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [isDeployingYield, setIsDeployingYield] = useState(false);
  const [isRecallingYield, setIsRecallingYield] = useState(false);
  const treasuryAuthority = process.env.NEXT_PUBLIC_TREASURY_AUTHORITY ?? "";
  const treasuryPda = getTreasuryAddress();
  const treasuryPdaAddress = treasuryPda.toBase58();
  const protocolFeeVaultAddress = deriveProtocolFeeVaultAddress(treasuryPda)[0].toBase58();
  const yieldStateAddress = deriveYieldStateAddress(treasuryPda)[0].toBase58();
  const configuredTreasuryWallet =
    getConfiguredTreasuryWallet()?.toBase58() ?? "Not configured";
  const connectedLpPositionAddress = wallet.publicKey
    ? deriveLiquidityPositionAddress(wallet.publicKey, treasuryPda)[0].toBase58()
    : "Connect wallet to derive LP position PDA";
  const isTreasuryOperator =
    Boolean(walletAddress) && walletAddress === treasuryAuthority;
  const operatorLabel = isTreasuryOperator
    ? "Treasury authority"
    : "LP / trader view";

  const handleDeposit = async () => {
    if (!wallet.publicKey || !wallet.sendTransaction) {
      toast.error("Connect Solflare before depositing liquidity.");
      return;
    }

    if (depositAmount <= 0) {
      toast.error("Enter a deposit amount greater than zero.");
      return;
    }

    setIsDepositing(true);

    try {
      const walletAddress = wallet.publicKey.toBase58();
      const onChainReady = await isTreasuryVaultReady(connection);
      const transaction = onChainReady
        ? await buildDepositLiquidityTransaction(
            connection,
            wallet.publicKey,
            depositAmount
          )
        : await buildTreasuryTransferTransaction(
            connection,
            wallet.publicKey,
            depositAmount
          );
      const simulation = await connection.simulateTransaction(transaction);
      if (simulation.value.err) {
        throw new Error(getSimulationErrorMessage(simulation.value.logs));
      }

      const signature = await wallet.sendTransaction(transaction, connection);
      await connection.confirmTransaction(signature, "confirmed");

      try {
        await api.depositVault({
          wallet: walletAddress,
          amount: depositAmount,
          action: "deposit",
          signature
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Backend sync failed.";
        toast.error(
          `Deposit was confirmed, but the backend did not record it: ${message}`
        );
        return;
      }

      void refetchVault();
      void refetchPosition();
      toast.success(
        onChainReady
          ? "LP deposit confirmed on-chain."
          : "Treasury transfer confirmed and deposit recorded."
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Deposit failed.");
    } finally {
      setIsDepositing(false);
    }
  };

  const handleWithdraw = async () => {
    if (!wallet.publicKey || !wallet.sendTransaction) {
      toast.error("Connect Solflare before withdrawing liquidity.");
      return;
    }

    if (withdrawAmount <= 0) {
      toast.error("Enter a withdrawal amount greater than zero.");
      return;
    }

    if (withdrawAmount > (position?.depositedAmount ?? 0)) {
      toast.error("Withdraw amount exceeds your recorded LP position.");
      return;
    }

    setIsWithdrawing(true);

    try {
      const onChainReady = await isTreasuryVaultReady(connection);
      if (!onChainReady) {
        throw new Error(
          "ShieldFi treasury is not initialized on-chain yet, so withdrawals are unavailable right now."
        );
      }

      const transaction = await buildWithdrawLiquidityTransaction(
        connection,
        wallet.publicKey,
        withdrawAmount
      );
      const simulation = await connection.simulateTransaction(transaction);
      if (simulation.value.err) {
        throw new Error(getSimulationErrorMessage(simulation.value.logs));
      }

      const signature = await wallet.sendTransaction(transaction, connection);
      await connection.confirmTransaction(signature, "confirmed");

      try {
        await api.withdrawVault({
          wallet: wallet.publicKey.toBase58(),
          amount: withdrawAmount,
          action: "withdraw",
          signature
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Backend sync failed.";
        toast.error(
          `Withdrawal was confirmed, but the backend did not record it: ${message}`
        );
        return;
      }

      void refetchVault();
      void refetchPosition();
      toast.success("LP withdrawal confirmed on-chain.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Withdrawal failed.");
    } finally {
      setIsWithdrawing(false);
    }
  };

  const handleDeployYield = async () => {
    if (!walletAddress || !wallet.publicKey || !wallet.sendTransaction) {
      toast.error("Connect Solflare before routing treasury capital to yield.");
      return;
    }

    if (!isTreasuryOperator) {
      toast.error("Only the configured treasury authority can deploy reserve capital.");
      return;
    }

    if (yieldDeployAmount <= 0) {
      toast.error("Enter a deployment amount greater than zero.");
      return;
    }

    setIsDeployingYield(true);

    try {
      const transaction = await buildDeployYieldTransaction(
        connection,
        wallet.publicKey,
        yieldDeployAmount,
      );
      const simulation = await connection.simulateTransaction(transaction);
      if (simulation.value.err) {
        throw new Error(getSimulationErrorMessage(simulation.value.logs));
      }

      const signature = await wallet.sendTransaction!(transaction, connection);
      await connection.confirmTransaction(signature, "confirmed");

      const response = await api.deployYield({
        wallet: walletAddress,
        amount: yieldDeployAmount,
        provider: yieldProvider.trim() || undefined,
        vaultAddress: yieldVaultAddress.trim() || undefined,
        signature
      });
      void refetchVault();
      toast.success(response.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Yield deployment failed.");
    } finally {
      setIsDeployingYield(false);
    }
  };

  const handleRecallYield = async () => {
    if (!walletAddress || !wallet.publicKey || !wallet.sendTransaction) {
      toast.error("Connect Solflare before recalling treasury capital.");
      return;
    }

    if (!isTreasuryOperator) {
      toast.error("Only the configured treasury authority can recall reserve capital.");
      return;
    }

    if (yieldRecallAmount <= 0) {
      toast.error("Enter a recall amount greater than zero.");
      return;
    }

    setIsRecallingYield(true);

    try {
      const transaction = await buildRecallYieldTransaction(
        connection,
        wallet.publicKey,
        yieldRecallAmount,
      );
      const simulation = await connection.simulateTransaction(transaction);
      if (simulation.value.err) {
        throw new Error(getSimulationErrorMessage(simulation.value.logs));
      }

      const signature = await wallet.sendTransaction!(transaction, connection);
      await connection.confirmTransaction(signature, "confirmed");

      const response = await api.recallYield({
        wallet: walletAddress,
        amount: yieldRecallAmount,
        signature
      });
      void refetchVault();
      toast.success(response.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Yield recall failed.");
    } finally {
      setIsRecallingYield(false);
    }
  };

  return (
    <div className="stack-layout">
      <section className="page-banner">
        <div>
          <p className="eyebrow">Treasury command center</p>
          <h1>Vault / LP Pool</h1>
          <p className="hero-text">
            LPs deposit into ShieldFi&apos;s reserve to underwrite protection.
            Excess reserve can be routed by the treasury authority only after
            payout liquidity is protected.
          </p>
        </div>
        <div className="banner-pill-row">
          <span className={isTreasuryOperator ? "live-pill" : "live-pill simulation"}>
            {operatorLabel}
          </span>
          <span className="live-pill">Wallet {shortAddress(walletAddress)}</span>
        </div>
      </section>

      <section className="stat-grid">
        <StatCard
          label="Treasury assets"
          value={formatSol(vault.totalTreasuryBalance)}
          helper="Total treasury capital across the reserve wallet and manual yield deployments"
        />
        <StatCard
          label="Treasury wallet"
          value={formatSol(vault.treasuryWalletBalance)}
          helper="Capital still sitting inside the ShieldFi treasury wallet"
          accent="amber"
        />
        <StatCard
          label="Deployed to yield"
          value={formatSol(vault.deployedToYield)}
          helper={
            vault.yieldProvider
              ? `Treasury capital manually routed to ${vault.yieldProvider}`
              : "No treasury capital is currently deployed into an external yield venue"
          }
          accent="cyan"
        />
        <StatCard
          label="Available liquidity"
          value={formatSol(vault.availablePayoutLiquidity)}
          helper="Payout capacity still available for active and future policies"
        />
        <StatCard
          label="Your LP position"
          value={formatSol(position?.depositedAmount ?? 0)}
          helper="Connected wallet deposit balance recorded in its LP account"
          accent="cyan"
        />
      </section>

      <VaultPerformance snapshot={vault} />

      <section className="data-card treasury-map-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Capital map</p>
            <h2>Where funds and records live</h2>
          </div>
          <ShieldCheck size={20} />
        </div>
        <p className="hero-text">
          ShieldFi keeps the user-facing promise simple: LP deposits and policy
          premiums support claims first. Protocol revenue and external yield
          routing are separated into reserve accounting, protocol-fee custody,
          and an allowlisted CPI executor path for real external vault deposits.
        </p>

        <div className="address-detail-grid">
          <AddressDetail
            label="ShieldFi program"
            value={SHIELDFI_PROGRAM_ID.toBase58()}
            helper="Anchor program that owns the treasury, policy, LP, and settlement instructions."
          />
          <AddressDetail
            label="Treasury PDA"
            value={treasuryPdaAddress}
            helper="On-chain reserve account used by the current Anchor instructions for LP deposits, premiums, and claim payouts."
          />
          <AddressDetail
            label="Configured reserve wallet"
            value={configuredTreasuryWallet}
            helper="Backend balance reference and legacy/manual reserve wallet configured for the app."
          />
          <AddressDetail
            label="Treasury authority"
            value={treasuryAuthority || "Not configured"}
            helper="Only this connected wallet can see the yield routing controls in the vault UI."
          />
          <AddressDetail
            label="Your LP position PDA"
            value={connectedLpPositionAddress}
            helper="Derived account that records the connected wallet's deposited amount and LP shares."
          />
          <AddressDetail
            label="Policy PDA pattern"
            value="PDA: policy + holder wallet + policy nonce"
            helper="Each protection purchase creates a separate policy account derived from the buyer and nonce."
          />
          <AddressDetail
            label="Protocol fee vault"
            value={protocolFeeVaultAddress}
            helper="On-chain PDA that receives the protocol's premium fee split."
          />
          <AddressDetail
            label="Yield state PDA"
            value={yieldStateAddress}
            helper="On-chain accounting record for authority-gated reserve deployments."
          />
        </div>

        <div className="flow-grid">
          <FlowCard
            icon={<WalletCards size={18} />}
            label="LP deposits"
            destination="Treasury PDA + LP position PDA"
            status="On-chain today"
            helper="Deposits transfer SOL into the treasury PDA and increase the wallet's LP position."
          />
          <FlowCard
            icon={<LockKeyhole size={18} />}
            label="Policy premiums"
            destination="Treasury PDA + policy PDA"
            status="On-chain today, mirrored by backend"
            helper="Premiums are paid into the treasury PDA while policy metadata is stored in the policy PDA and synced for the UI."
          />
          <FlowCard
            icon={<Coins size={18} />}
            label="Claim payouts"
            destination="Policy holder wallet"
            status="On-chain today"
            helper="Expired triggered policies pay the holder from available treasury liquidity."
          />
          <FlowCard
            icon={<Database size={18} />}
            label="Protocol revenue"
            destination="Backend accounting"
            status="Premium fees on-chain, trade fees backend today"
            helper="Policy premium fees now split to the protocol fee PDA. Trading fee revenue still needs Jupiter fee-account integration."
          />
          <FlowCard
            icon={<ArrowRightLeft size={18} />}
            label="Yield deployment"
            destination={vault.yieldProvider ?? "Not deployed"}
            status="Authority gated, CPI-capable"
            helper="Only the treasury authority can record deploy/recall actions. For real Kamino/Meteora deposits, the backend must assemble the external CPI payload."
          />
        </div>

        <div className="security-roadmap-card">
          <div>
            <p className="eyebrow">Security layer notes</p>
            <h3>What should be hardened next</h3>
          </div>
          <ul>
            <li>On-chain: protocol fee vault, premium split, yield authority checks, reserve buffers, LP NAV shares, and an allowlisted yield CPI executor are now implemented.</li>
            <li>Backend: next step is Kamino/Meteora SDK wiring that builds the exact external instruction data and account list for the CPI executor.</li>
            <li>Backend: keep indexing policies, trades, and analytics, but treat backend revenue numbers as mirrors of on-chain vaults.</li>
            <li>Backend: require signed admin messages for yield actions, not only a wallet address in the request body.</li>
          </ul>
        </div>
      </section>

      <section className="vault-action-grid">
        <article className="data-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">LP capital</p>
              <h2>Deposit into the reserve</h2>
            </div>
            <Coins size={20} />
          </div>
          <label className="field">
            <span>Deposit amount (SOL)</span>
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={depositAmount}
              onChange={(event) => setDepositAmount(Number(event.target.value))}
            />
          </label>
          <button
            type="button"
            className="primary-button"
            onClick={handleDeposit}
            disabled={isDepositing}
          >
            <Landmark size={18} />
            <span>{isDepositing ? "Depositing..." : "Deposit Liquidity"}</span>
          </button>
        </article>

        <article className="data-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">LP redemption</p>
              <h2>Withdraw from the reserve</h2>
            </div>
            <TrendingUp size={20} />
          </div>
          <label className="field">
            <span>Withdraw amount (SOL)</span>
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={withdrawAmount}
              onChange={(event) => setWithdrawAmount(Number(event.target.value))}
            />
          </label>
          <p>
            Wallet balance recorded in the LP account:{" "}
            {formatSol(position?.depositedAmount ?? 0)}
          </p>
          <button
            type="button"
            className="secondary-button"
            onClick={handleWithdraw}
            disabled={isWithdrawing || (position?.depositedAmount ?? 0) <= 0}
          >
            <span>{isWithdrawing ? "Withdrawing..." : "Withdraw Liquidity"}</span>
          </button>
        </article>
      </section>

      {isTreasuryOperator ? (
        <section className="vault-action-grid">
          <article className="data-card">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Operator yield routing</p>
                <h2>Deploy excess reserve</h2>
              </div>
              <ArrowRightLeft size={20} />
            </div>
            <p className="hero-text">
              This control is visible only to the configured treasury authority.
              It records an operator decision to move available reserve capital
              into a yield venue while preserving payout liquidity accounting.
              Protocol-specific execution can use the allowlisted CPI path once
              the backend assembles the Kamino/Meteora instruction.
            </p>
            <label className="field">
              <span>Yield provider</span>
              <input
                type="text"
                value={yieldProvider}
                onChange={(event) => setYieldProvider(event.target.value)}
                placeholder="kamino"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>Vault address or reference</span>
              <input
                type="text"
                value={yieldVaultAddress}
                onChange={(event) => setYieldVaultAddress(event.target.value)}
                placeholder="Optional vault address"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>Deploy amount (SOL)</span>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={yieldDeployAmount}
                onChange={(event) => setYieldDeployAmount(Number(event.target.value))}
              />
            </label>
            <button
              type="button"
              className="primary-button"
              onClick={handleDeployYield}
              disabled={isDeployingYield}
            >
              <ArrowRightLeft size={18} />
              <span>{isDeployingYield ? "Deploying..." : "Deploy Excess Reserve"}</span>
            </button>
          </article>

          <article className="data-card">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Operator recall</p>
                <h2>Bring reserve capital back</h2>
              </div>
              <TrendingUp size={20} />
            </div>
            <p>
              Current destination:{" "}
              {vault.yieldProvider ? `${vault.yieldProvider}` : "Not deployed"}
            </p>
            <p>
              Vault reference:{" "}
              {vault.yieldVaultAddress ? vault.yieldVaultAddress : "Not set"}
            </p>
            <p>
              Capital currently deployed to yield: {formatSol(vault.deployedToYield)}
            </p>
            <label className="field">
              <span>Recall amount (SOL)</span>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={yieldRecallAmount}
                onChange={(event) => setYieldRecallAmount(Number(event.target.value))}
              />
            </label>
            <button
              type="button"
              className="secondary-button"
              onClick={handleRecallYield}
              disabled={isRecallingYield || vault.deployedToYield <= 0}
            >
              <span>{isRecallingYield ? "Recalling..." : "Recall Reserve Capital"}</span>
            </button>
          </article>
        </section>
      ) : (
        <section className="data-card treasury-allocation-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Treasury allocation</p>
              <h2>Reserve strategy</h2>
            </div>
            <KeyRound size={20} />
          </div>
          <p className="hero-text">
            ShieldFi users do not manually send pooled reserve capital to Kamino
            or Meteora from this page. LPs deposit into the underwriting reserve;
            the treasury authority can route excess capital only from the
            protected reserve buffer.
          </p>
          <div className="allocation-grid">
            <div>
              <span>Idle reserve</span>
              <strong>{formatSol(vault.treasuryWalletBalance)}</strong>
              <p>Capital still available inside ShieldFi reserve accounting.</p>
            </div>
            <div>
              <span>Payout liquidity</span>
              <strong>{formatSol(vault.availablePayoutLiquidity)}</strong>
              <p>Liquidity currently marked available for policy payouts.</p>
            </div>
            <div>
              <span>External yield</span>
              <strong>{formatSol(vault.deployedToYield)}</strong>
              <p>
                {vault.yieldProvider
                  ? `Treasury accounting shows capital routed to ${vault.yieldProvider}.`
                  : "No reserve capital is currently deployed to an external venue."}
              </p>
            </div>
            <div>
              <span>Yield venue</span>
              <strong>{vault.yieldProvider ?? "Not deployed"}</strong>
              <p>
                {vault.yieldVaultAddress
                  ? `Reference: ${shortAddress(vault.yieldVaultAddress)}`
                  : "No vault reference is set."}
              </p>
            </div>
          </div>
          <p className="authority-note">
            Operator controls are hidden because the connected wallet is not the
            treasury authority. This keeps ShieldFi positioned as protected
            underwriting yield, not a public shortcut to external vaults.
          </p>
        </section>
      )}
    </div>
  );
}
