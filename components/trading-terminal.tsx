"use client";

import { Buffer } from "buffer";
import { startTransition, useDeferredValue, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ArrowUpDown, ShieldCheck, Zap } from "lucide-react";
import { VersionedTransaction } from "@solana/web3.js";
import { toast } from "sonner";

import { CandlestickChart } from "@/components/candlestick-chart";
import { TradeTable } from "@/components/trade-table";
import { usePollingQuery } from "@/hooks/use-polling-query";
import { api } from "@/lib/api";
import {
  createEmptyQuote,
  createEmptyTradeQuote,
  EMPTY_MARKET,
  EMPTY_TRADES,
} from "@/lib/empty-state";

import { formatCurrency, formatSol, shortAddress } from "@/lib/format";
import {
  buildPremiumPaymentTransaction,
  getSimulationErrorMessage,
  isTreasuryVaultReady,
  prepareProtectionPurchase,
} from "@/lib/shieldfi-client";
import type { TradeQuote } from "@/lib/types";

type TradeSide = "buy" | "sell";

function isMainnetNetwork(network: string) {
  const normalized = network.toLowerCase();
  return normalized === "mainnet" || normalized === "mainnet-beta";
}

export function TradingTerminal() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const walletAddress = wallet.publicKey?.toBase58();
  const [tradeSide, setTradeSide] = useState<TradeSide>("buy");
  const [inputToken, setInputToken] = useState("USDC");
  const [outputToken, setOutputToken] = useState("SOL");
  const [inputAmount, setInputAmount] = useState(250);
  const [slippageBps, setSlippageBps] = useState(50);
  const [protectionEnabled, setProtectionEnabled] = useState(true);
  const [protectionDurationHours, setProtectionDurationHours] = useState(48);
  const [protectionDownsidePercent, setProtectionDownsidePercent] =
    useState(40);
  const [quote, setQuote] = useState<TradeQuote>(
    createEmptyTradeQuote({
      protectionQuote: createEmptyQuote({
        token: "SOL",
        amount: 0,
        durationHours: 48,
        downsidePercent: 40,
      }),
    }),
  );
  const [isQuoting, setIsQuoting] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const deferredAmount = useDeferredValue(inputAmount);
  const isBuyingSol = tradeSide === "buy";
  const estimatedPriceLabel = "USDC per SOL";
  const solanaNetwork = process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet";
  const isSimulationMode = !isMainnetNetwork(solanaNetwork);
  const hasUsableQuote = quote.inputAmount > 0 && quote.expectedOutputAmount > 0;
  const canSubmitOrder = hasUsableQuote && (isSimulationMode || quote.executable);
  const actionLabel = !hasUsableQuote
    ? "Enter Amount"
    : isSimulationMode
      ? `Simulate ${isBuyingSol ? "Buy" : "Sell"} SOL`
      : !quote.executable
        ? "Quote Only"
        : `${isBuyingSol ? "Buy" : "Sell"} SOL`;
  const quoteWarning = isSimulationMode
    ? "Devnet simulation mode is active. ShieldFi records this order from the live quote, but it does not submit a Jupiter swap transaction."
    : quote.warning;
  const statusNote = isSimulationMode
    ? "Devnet keeps the experience testable: the order is simulated, and SOL-buy protection can still be tested against the devnet program."
    : protectionEnabled && isBuyingSol
      ? "A confirmed buy order can immediately buy cover on the resulting SOL position."
      : "Spot execution is routed in the background while the UI behaves like a buy/sell trading ticket.";

  const { data: market } = usePollingQuery(
    () => api.getMarket("SOL"),
    EMPTY_MARKET,
    30_000,
  );
  const { data: recentTrades, refetch: refetchTrades } = usePollingQuery(
    () => (walletAddress ? api.getTrades(walletAddress) : Promise.resolve(EMPTY_TRADES)),
    EMPTY_TRADES,
    15_000,
    [walletAddress],
  );

  useEffect(() => {
    if (!isBuyingSol) {
      setProtectionEnabled(false);
    }
  }, [isBuyingSol]);

  const handleSideChange = (side: TradeSide) => {
    setTradeSide(side);

    if (side === "buy") {
      setInputToken("USDC");
      setOutputToken("SOL");
      setInputAmount(250);
      setProtectionEnabled(true);
      return;
    }

    setInputToken("SOL");
    setOutputToken("USDC");
    setInputAmount(1);
    setProtectionEnabled(false);
  };

  useEffect(() => {
    let active = true;

    if (deferredAmount <= 0 || inputToken === outputToken) {
      setQuote((current) => ({
        ...current,
        inputToken,
        outputToken,
        inputAmount: deferredAmount,
        expectedOutputAmount: 0,
        minimumOutputAmount: 0,
        executionPrice: 0,
        routePlan: [],
        executable: false,
        warning: null,
      }));
      return () => {
        active = false;
      };
    }

    setIsQuoting(true);

    void api
      .getTradeQuote({
        wallet: walletAddress,
        inputToken,
        outputToken,
        inputAmount: deferredAmount,
        slippageBps,
        protectionDurationHours: protectionEnabled
          ? protectionDurationHours
          : undefined,
        protectionDownsidePercent: protectionEnabled
          ? protectionDownsidePercent
          : undefined,
      })
      .then((next) => {
        if (!active) {
          return;
        }

        startTransition(() => {
          setQuote(next);
        });
      })
      .catch((error) => {
        if (!active) {
          return;
        }

        toast.error(
          error instanceof Error
            ? error.message
            : "Failed to refresh trade quote.",
        );
      })
      .finally(() => {
        if (active) {
          setIsQuoting(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    deferredAmount,
    inputToken,
    outputToken,
    protectionDownsidePercent,
    protectionDurationHours,
    protectionEnabled,
    slippageBps,
    walletAddress,
  ]);

  const handleExecute = async () => {
    if (!wallet.publicKey) {
      toast.error("Connect Solflare before executing a trade.");
      return;
    }

    if (!hasUsableQuote) {
      toast.error("Enter a valid order amount and wait for a quote first.");
      return;
    }

    if (!isSimulationMode && !quote.executable) {
      toast.error(
        quote.warning ??
          "This quote is not executable right now. Refresh the quote and try again.",
      );
      return;
    }

    const needsLiveSignature = Boolean(
      !isSimulationMode && quote.unsignedTransaction && quote.requestId,
    );
    if (needsLiveSignature && !wallet.signTransaction) {
      toast.error("This wallet cannot sign the Jupiter swap transaction.");
      return;
    }

    if (protectionEnabled && quote.protectionQuote && !wallet.sendTransaction) {
      toast.error(
        "This wallet cannot submit the follow-up protection transaction.",
      );
      return;
    }

    setIsExecuting(true);

    try {
      const payload: Parameters<typeof api.executeTrade>[0] = {
        wallet: wallet.publicKey.toBase58(),
        quote,
        simulate: isSimulationMode,
      };

      if (needsLiveSignature && quote.unsignedTransaction) {
        const transaction = VersionedTransaction.deserialize(
          Buffer.from(quote.unsignedTransaction, "base64"),
        );
        const signed = await wallet.signTransaction!(transaction);
        payload.signedTransaction = Buffer.from(signed.serialize()).toString(
          "base64",
        );
      }

      const trade = await api.executeTrade(payload);
      void refetchTrades();

      if (protectionEnabled && quote.protectionQuote) {
        try {
          const onChainReady = await isTreasuryVaultReady(connection);
          let protectionSignature: string;
          let policyId: string | undefined;

          if (onChainReady) {
            const { transaction, policyAddress } =
              await prepareProtectionPurchase(
                connection,
                wallet.publicKey,
                quote.protectionQuote,
              );
            const simulation =
              await connection.simulateTransaction(transaction);
            if (simulation.value.err) {
              throw new Error(getSimulationErrorMessage(simulation.value.logs));
            }

            protectionSignature = await wallet.sendTransaction!(
              transaction,
              connection,
            );
            await connection.confirmTransaction(
              protectionSignature,
              "confirmed",
            );
            policyId = policyAddress.toBase58();
          } else {
            const transaction = await buildPremiumPaymentTransaction(
              connection,
              wallet.publicKey,
              quote.protectionQuote.premium,
            );
            const simulation =
              await connection.simulateTransaction(transaction);
            if (simulation.value.err) {
              throw new Error(getSimulationErrorMessage(simulation.value.logs));
            }

            protectionSignature = await wallet.sendTransaction!(
              transaction,
              connection,
            );
            await connection.confirmTransaction(
              protectionSignature,
              "confirmed",
            );
          }

          await api.createPolicy({
            wallet: wallet.publicKey.toBase58(),
            quote: quote.protectionQuote,
            signature: protectionSignature,
            tradeId: trade.id,
            policyId,
          });

          toast.success(
            trade.simulated
              ? "Devnet order simulated and protection purchased."
              : "Trade executed and protection purchased.",
          );
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Protection purchase failed unexpectedly.";
          toast.error(`Trade completed, but protection failed: ${message}`);
        }

        return;
      }

      toast.success(
        trade.simulated
          ? "Devnet order simulated and recorded."
          : `${isBuyingSol ? "Buy" : "Sell"} order executed successfully.`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Trade execution failed.",
      );
    } finally {
      setIsExecuting(false);
    }
  };

  return (
    <div className="stack-layout">
      <section className="page-banner">
        <div>
          <p className="eyebrow">Execution terminal</p>
          <h1>Trade SOL/USDC</h1>
          <p className="hero-text">
            Buy or sell SOL against USDC with routed execution in the
            background, then attach downside protection to long SOL exposure.
          </p>
        </div>
        <div className="banner-pill-row">
          <span className={isSimulationMode ? "live-pill simulation" : "live-pill"}>
            {isSimulationMode ? "Simulation Mode" : "Mainnet Live"}
          </span>
          <span className="live-pill">Wallet {shortAddress(walletAddress)}</span>
        </div>
      </section>

      <section className="trade-terminal-grid">
        <article className="data-card trade-chart-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Live market</p>
              <h2>{market.asset.symbol}/USDC structure</h2>
              <span className="market-data-pill">
                {market.isRealData ? market.source : "Spot only - candles unavailable"}
              </span>
            </div>
            <div className="trade-meta-pill">
              <span>{formatCurrency(market.asset.price)}</span>
              <strong
                className={
                  market.asset.change24h >= 0
                    ? "positive-text"
                    : "negative-text"
                }
              >
                {market.asset.change24h >= 0 ? "+" : ""}
                {market.asset.change24h.toFixed(2)}%
              </strong>
            </div>
          </div>

          <CandlestickChart candles={market.candles} />

          <div className="market-stats-grid">
            <div className="hero-metric">
              <span>{market.windowLabel} High</span>
              <strong>{formatCurrency(market.high24h)}</strong>
            </div>
            <div className="hero-metric">
              <span>{market.windowLabel} Low</span>
              <strong>{formatCurrency(market.low24h)}</strong>
            </div>
            <div className="hero-metric">
              <span>{market.windowLabel} Volume</span>
              <strong>{market.volume24h.toLocaleString()}</strong>
            </div>
          </div>
        </article>

        <article className="data-card trade-form-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Spot order ticket</p>
              <h2>{isBuyingSol ? "Buy SOL" : "Sell SOL"}</h2>
            </div>
            <span className="market-data-pill">SOL/USDC</span>
          </div>

          <div className="order-side-toggle" role="tablist" aria-label="Trade side">
            <button
              type="button"
              className={isBuyingSol ? "active" : ""}
              onClick={() => handleSideChange("buy")}
              aria-selected={isBuyingSol}
            >
              Buy SOL
            </button>
            <button
              type="button"
              className={!isBuyingSol ? "active sell" : "sell"}
              onClick={() => handleSideChange("sell")}
              aria-selected={!isBuyingSol}
            >
              Sell SOL
            </button>
          </div>

          {isSimulationMode && (
            <div className="simulation-mode-card">
              <strong>Devnet simulation mode</strong>
              <span>
                Quotes and real candles stay live, but buy/sell orders are
                recorded as simulated trades instead of submitting Jupiter
                mainnet transactions.
              </span>
            </div>
          )}

          <div className="currency-pair-card">
            <div>
              <span>{isBuyingSol ? "You pay" : "You sell"}</span>
              <strong>{inputToken}</strong>
            </div>
            <ArrowUpDown size={18} />
            <div>
              <span>You receive</span>
              <strong>{outputToken}</strong>
            </div>
          </div>

          <div className="field-grid">
            <label className="field">
              <span>{isBuyingSol ? "Spend amount (USDC)" : "Sell amount (SOL)"}</span>
              <input
                type="number"
                min={0.01}
                step={isBuyingSol ? 0.01 : 0.001}
                value={inputAmount}
                onChange={(event) => setInputAmount(Number(event.target.value))}
              />
            </label>

            <label className="field">
              <span>Order type</span>
              <select value="market" disabled>
                <option value="market">Market</option>
              </select>
            </label>
          </div>

          <div className="field-grid">
            <label className="field">
              <span>Max slippage (bps)</span>
              <input
                type="number"
                min={10}
                max={300}
                step={5}
                value={slippageBps}
                onChange={(event) => setSlippageBps(Number(event.target.value))}
              />
            </label>
            <div className="quote-line compact">
              <span>Reference market</span>
              <strong>{formatCurrency(market.asset.price)}</strong>
            </div>
          </div>

          <div className="trade-quote-grid">
            <div className="quote-line">
              <span>{isBuyingSol ? "Estimated SOL received" : "Estimated USDC received"}</span>
              <strong>
                {quote.expectedOutputAmount.toFixed(4)} {quote.outputToken}
              </strong>
            </div>
            <div className="quote-line">
              <span>{isBuyingSol ? "Minimum SOL received" : "Minimum USDC received"}</span>
              <strong>
                {quote.minimumOutputAmount.toFixed(4)} {quote.outputToken}
              </strong>
            </div>
            <div className="quote-line">
              <span>Estimated fill price</span>
              <strong>
                {formatCurrency(quote.executionPrice, 4)} {estimatedPriceLabel}
              </strong>
            </div>
            <div className="quote-line">
              <span>Price impact</span>
              <strong>{quote.priceImpactPct.toFixed(3)}%</strong>
            </div>
          </div>

          <div className="insurance-toggle">
            <div>
              <p className="eyebrow">Trade loss protection</p>
              <h3>
                {isBuyingSol
                  ? "Protect this SOL buy after execution"
                  : "Protection is available for SOL buys"}
              </h3>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={protectionEnabled}
                disabled={!isBuyingSol}
                onChange={(event) => setProtectionEnabled(event.target.checked)}
              />
              <span />
            </label>
          </div>

          {protectionEnabled &&
            isBuyingSol &&
            quote.protectionQuote && (
              <div className="trade-insurance-box">
                <div className="field-grid">
                  <label className="field">
                    <span>Protection duration (hours)</span>
                    <select
                      value={protectionDurationHours}
                      onChange={(event) =>
                        setProtectionDurationHours(Number(event.target.value))
                      }
                    >
                      <option value={24}>24</option>
                      <option value={48}>48</option>
                      <option value={72}>72</option>
                    </select>
                  </label>

                  <label className="field">
                    <span>Loss floor (%)</span>
                    <select
                      value={protectionDownsidePercent}
                      onChange={(event) =>
                        setProtectionDownsidePercent(Number(event.target.value))
                      }
                    >
                      <option value={20}>20</option>
                      <option value={30}>30</option>
                      <option value={40}>40</option>
                    </select>
                  </label>
                </div>

                <div className="trade-quote-grid">
                  <div className="quote-line">
                    <span>Estimated premium</span>
                    <strong>
                      {formatSol(quote.protectionQuote.premium, 3)}
                    </strong>
                  </div>
                  <div className="quote-line">
                    <span>Estimated max payout</span>
                    <strong>
                      {formatSol(quote.protectionQuote.maxPayout, 3)}
                    </strong>
                  </div>
                  <div className="quote-line">
                    <span>Trigger price</span>
                    <strong>
                      {formatCurrency(quote.protectionQuote.triggerPrice)}
                    </strong>
                  </div>
                  <div className="quote-line">
                    <span>Protected size</span>
                    <strong>
                      {quote.protectionQuote.amount.toFixed(4)} SOL
                    </strong>
                  </div>
                </div>
              </div>
            )}

          <div className="route-plan-list">
            {quote.routePlan.map((route, index) => (
              <div key={`${route.label}-${index}`} className="route-pill">
                <div>
                  <span>{route.label}</span>
                  <strong>{route.percent.toFixed(0)}%</strong>
                </div>
                <small>
                  {route.inputAmount.toFixed(3)} {inputToken} {"->"}{" "}
                  {route.outputAmount.toFixed(3)} {outputToken}
                </small>
              </div>
            ))}
          </div>

          {quoteWarning && <p className="warning-copy">{quoteWarning}</p>}

          <div className="action-row">
            <button
              type="button"
              className="primary-button"
              onClick={handleExecute}
              disabled={isExecuting || isQuoting || !canSubmitOrder}
            >
              <Zap size={18} />
              <span>
                {isExecuting
                  ? isSimulationMode
                    ? "Simulating..."
                    : "Executing..."
                  : isQuoting
                    ? "Refreshing Quote..."
                    : actionLabel}
              </span>
            </button>
            <div className="trade-status-note">
              <ShieldCheck size={16} />
              <span>{statusNote}</span>
            </div>
          </div>
        </article>
      </section>
      <TradeTable trades={recentTrades} />
    </div>
  );
}
