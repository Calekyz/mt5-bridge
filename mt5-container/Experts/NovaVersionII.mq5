//+------------------------------------------------------------------+
//| Nova Version II v2.15                                            |
//| Remote grid bot · NovaV2_* globals · No account lock             |
//| v2.15 — Trailing SL hardening (fallback, stops-level, prints)    |
//+------------------------------------------------------------------+
#property copyright "PipTrader AI"
#property version   "2.15"
#property strict

input int    NumberOfOrders              = 1;
input int    EntryDistance               = 50;
input int    StepDistance                = 25;
input double LotSize                     = 0.01;
input int    TrailingStopPoints          = 20;
input int    TrailingPendingDistance     = 50;
input int    TrailingTriggerProfitPoints = 0;
input int    MagicNumber                 = 7049;
input string TradeComment                = "Nova Version II";
input int    StartupDelaySeconds         = 0;
input bool   UseTimeFilter               = false;
input int    StartHour                   = 8;
input int    EndHour                     = 20;
input double MaxDailyLoss                = 0.0;
input double MaxDrawdownPercent          = 25.0;

int    RT_NumberOfOrders;
int    RT_EntryDistance;
int    RT_StepDistance;
double RT_LotSize;
int    RT_TrailingStopPoints;
int    RT_TrailingPendingDistance;
int    RT_TrailingTriggerProfitPoints;
int    RT_MagicNumber;
int    RT_StartupDelaySeconds;
bool   RT_UseTimeFilter;
int    RT_StartHour;
int    RT_EndHour;
double RT_MaxDailyLoss;
double RT_MaxDrawdownPercent;

bool     TradingEnabled = false;
datetime LastCommandCheck = 0;
datetime CurrentDay = 0;
datetime StartupTime = 0;
double   StartingBalance = 0;
int      prevBuyCount = -1;
int      prevSellCount = -1;

string GetErrorDescription(int e) {
   switch(e) {
      case 10004: return "Trade timeout";
      case 10006: return "Invalid price";
      case 10007: return "Invalid stops";
      case 10008: return "Invalid volume";
      case 10009: return "Market closed";
      case 10010: return "Trade disabled";
      case 10011: return "Not enough money";
      case 10013: return "Off quotes";
      case 10014: return "Broker busy";
      case 10027: return "AutoTrading disabled";
      default:    return "Error " + IntegerToString(e);
   }
}

int GetFillingMode() {
   int fm = (int)SymbolInfoInteger(Symbol(), SYMBOL_FILLING_MODE);
   if((fm & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC) return ORDER_FILLING_IOC;
   if((fm & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK) return ORDER_FILLING_FOK;
   return ORDER_FILLING_RETURN;
}

int CountOpenPositions(bool isBuy) {
   int c = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--) {
      ulong t = PositionGetTicket(i);
      if(PositionSelectByTicket(t)) {
         if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
         if(((PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY)) == isBuy) c++;
      }
   }
   return c;
}
int CountAllOpenPositions() { return CountOpenPositions(true) + CountOpenPositions(false); }

int CountPendingOrders() {
   int c = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--) {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int ty = (int)OrderGetInteger(ORDER_TYPE);
      if(ty == ORDER_TYPE_BUY_STOP || ty == ORDER_TYPE_SELL_STOP) c++;
   }
   return c;
}

void CloseAllPositions(bool isBuy) {
   for(int i = PositionsTotal() - 1; i >= 0; i--) {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      if(((PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY)) != isBuy) continue;
      double price = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      MqlTradeRequest r = {}; MqlTradeResult res = {};
      r.action = TRADE_ACTION_DEAL;
      r.symbol = Symbol();
      r.volume = PositionGetDouble(POSITION_VOLUME);
      r.type = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      r.price = price;
      r.position = t;
      r.deviation = 50;
      r.magic = RT_MagicNumber;
      r.type_filling = GetFillingMode();
      if(!OrderSend(r, res)) Print("Close fail #", t, " err: ", GetErrorDescription(res.retcode));
   }
}

void CancelAllPendingOrders() {
   for(int i = OrdersTotal() - 1; i >= 0; i--) {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int ty = (int)OrderGetInteger(ORDER_TYPE);
      if(ty != ORDER_TYPE_BUY_STOP && ty != ORDER_TYPE_SELL_STOP) continue;
      MqlTradeRequest r = {}; MqlTradeResult res = {};
      r.action = TRADE_ACTION_REMOVE;
      r.order = t;
      if(!OrderSend(r, res)) Print("Cancel fail #", t, " err: ", GetErrorDescription(res.retcode));
   }
}

void CancelPendingOrdersOfType(int orderType) {
   for(int i = OrdersTotal() - 1; i >= 0; i--) {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      if((int)OrderGetInteger(ORDER_TYPE) != orderType) continue;
      MqlTradeRequest r = {}; MqlTradeResult res = {};
      r.action = TRADE_ACTION_REMOVE;
      r.order = t;
      OrderSend(r, res);
   }
}

void PlaceBothPendingOrders() {
   if(CountPendingOrders() > 0) return;
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   double bid = SymbolInfoDouble(Symbol(), SYMBOL_BID);
   double ask = SymbolInfoDouble(Symbol(), SYMBOL_ASK);
   long sl = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minD = sl * pt;
   for(int i = 0; i < RT_NumberOfOrders; i++) {
      int d = RT_EntryDistance + i * RT_StepDistance;
      double sp = NormalizeDouble(bid - d * pt, dg);
      double bp = NormalizeDouble(ask + d * pt, dg);
      if((bid - sp) < minD) sp = bid - minD;
      if((bp - ask) < minD) bp = ask + minD;
      MqlTradeRequest rs = {}; MqlTradeResult rrs = {};
      rs.action = TRADE_ACTION_PENDING;
      rs.symbol = Symbol(); rs.volume = RT_LotSize;
      rs.type = ORDER_TYPE_SELL_STOP; rs.price = sp;
      rs.magic = RT_MagicNumber; rs.comment = TradeComment + " Sell";
      rs.type_filling = GetFillingMode();
      if(OrderSend(rs, rrs)) Print("✅ SELL STOP #", rrs.order, " @ ", sp, " lot=", RT_LotSize);
      else Print("❌ SELL STOP fail: ", GetErrorDescription(rrs.retcode));
      MqlTradeRequest rb = {}; MqlTradeResult rrb = {};
      rb.action = TRADE_ACTION_PENDING;
      rb.symbol = Symbol(); rb.volume = RT_LotSize;
      rb.type = ORDER_TYPE_BUY_STOP; rb.price = bp;
      rb.magic = RT_MagicNumber; rb.comment = TradeComment + " Buy";
      rb.type_filling = GetFillingMode();
      if(OrderSend(rb, rrb)) Print("✅ BUY STOP #", rrb.order, " @ ", bp, " lot=", RT_LotSize);
      else Print("❌ BUY STOP fail: ", GetErrorDescription(rrb.retcode));
   }
}

void PlaceTrailingPendingForDirection(bool isBuy) {
   int orderType = isBuy ? ORDER_TYPE_BUY_STOP : ORDER_TYPE_SELL_STOP;
   CancelPendingOrdersOfType(orderType);
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   long sl = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minD = sl * pt;
   double price;
   if(isBuy) {
      price = SymbolInfoDouble(Symbol(), SYMBOL_ASK) + RT_TrailingPendingDistance * pt;
      if(price - SymbolInfoDouble(Symbol(), SYMBOL_ASK) < minD)
         price = SymbolInfoDouble(Symbol(), SYMBOL_ASK) + minD;
   } else {
      price = SymbolInfoDouble(Symbol(), SYMBOL_BID) - RT_TrailingPendingDistance * pt;
      if(SymbolInfoDouble(Symbol(), SYMBOL_BID) - price < minD)
         price = SymbolInfoDouble(Symbol(), SYMBOL_BID) - minD;
   }
   price = NormalizeDouble(price, dg);
   MqlTradeRequest req = {}; MqlTradeResult res = {};
   req.action = TRADE_ACTION_PENDING;
   req.symbol = Symbol(); req.volume = RT_LotSize;
   req.type = (ENUM_ORDER_TYPE)orderType;
   req.price = price; req.magic = RT_MagicNumber;
   req.comment = TradeComment + " re-entry";
   req.type_filling = GetFillingMode();
   OrderSend(req, res);
}

double GetOpenPositionProfitPoints() {
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   for(int i = PositionsTotal() - 1; i >= 0; i--) {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      bool isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double cur = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      return isBuy ? (cur - open) / pt : (open - cur) / pt;
   }
   return 0.0;
}

void CheckAndStartNewCycle() {
   if(CountPendingOrders() == 0 && CountAllOpenPositions() == 0 && TradingEnabled) {
      PlaceBothPendingOrders();
   }
}

//+------------------------------------------------------------------+
//| FIXED ManageTrailingStops (v2.15)                                |
//+------------------------------------------------------------------+
void ManageTrailingStops() {
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   long stopsLevel = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minD = stopsLevel * pt;

   int trailPoints = RT_TrailingStopPoints;
   if(trailPoints <= 0) trailPoints = TrailingStopPoints;
   if(trailPoints <= 0) trailPoints = 20;

   for(int i = PositionsTotal() - 1; i >= 0; i--) {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      bool isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double cSL = PositionGetDouble(POSITION_SL);
      double cp = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      double pp = isBuy ? (cp - open) / pt : (open - cp) / pt;

      if(pp > trailPoints) {
         double nSL = isBuy ? cp - trailPoints * pt : cp + trailPoints * pt;
         nSL = NormalizeDouble(nSL, dg);

         if(isBuy && (cp - nSL) < minD) continue;
         if(!isBuy && (nSL - cp) < minD) continue;

         bool needUpdate = (cSL == 0) || (isBuy && nSL > cSL) || (!isBuy && nSL < cSL);
         if(!needUpdate) continue;

         MqlTradeRequest r = {}; MqlTradeResult res = {};
         r.action = TRADE_ACTION_SLTP;
         r.position = t;
         r.sl = nSL;
         r.tp = PositionGetDouble(POSITION_TP);
         if(OrderSend(r, res)) {
            Print("🔧 Trail SL #", t, " ", isBuy ? "BUY" : "SELL",
                  " → ", DoubleToString(nSL, dg),
                  " | profitPips=", DoubleToString(pp, 0),
                  " | trailPoints=", trailPoints);
         } else {
            Print("Trail SL fail #", t, " err: ", GetErrorDescription(res.retcode));
         }
      }
   }
}

void ManageTrailingPending() {
   int bc = CountOpenPositions(true), sc = CountOpenPositions(false);
   int total = bc + sc;
   if(total == 0) return;
   if(bc > 0 && sc > 0) {
      ulong oldT = 0; datetime oldTime = 0;
      for(int i = PositionsTotal() - 1; i >= 0; i--) {
         ulong t = PositionGetTicket(i);
         if(!PositionSelectByTicket(t)) continue;
         if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
         datetime ot = (datetime)PositionGetInteger(POSITION_TIME);
         if(oldT == 0 || ot < oldTime) { oldT = t; oldTime = ot; }
      }
      if(oldT > 0) {
         bool isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
         double price = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
         MqlTradeRequest r = {}; MqlTradeResult res = {};
         r.action = TRADE_ACTION_DEAL;
         r.symbol = Symbol();
         r.volume = PositionGetDouble(POSITION_VOLUME);
         r.type = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
         r.price = price; r.position = oldT;
         r.magic = RT_MagicNumber;
         r.type_filling = GetFillingMode();
         OrderSend(r, res);
      }
      return;
   }
   if(total != 1) return;
   bool isBuyPos = (bc == 1);
   int needed = isBuyPos ? ORDER_TYPE_SELL_STOP : ORDER_TYPE_BUY_STOP;
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   long sl = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minD = sl * pt;
   double profitPts = GetOpenPositionProfitPoints();
   bool allowTrail = (profitPts > 0) && (RT_TrailingTriggerProfitPoints == 0 || profitPts > RT_TrailingTriggerProfitPoints);
   ulong pendT = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--) {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      if((int)OrderGetInteger(ORDER_TYPE) == needed) { pendT = t; break; }
   }
   if(allowTrail) {
      double np = isBuyPos
         ? NormalizeDouble(SymbolInfoDouble(Symbol(), SYMBOL_BID) - RT_TrailingPendingDistance * pt, dg)
         : NormalizeDouble(SymbolInfoDouble(Symbol(), SYMBOL_ASK) + RT_TrailingPendingDistance * pt, dg);
      if(pendT == 0) {
         MqlTradeRequest r = {}; MqlTradeResult res = {};
         r.action = TRADE_ACTION_PENDING;
         r.symbol = Symbol(); r.volume = RT_LotSize;
         r.type = (ENUM_ORDER_TYPE)needed; r.price = np;
         r.magic = RT_MagicNumber;
         r.comment = TradeComment + " trailing";
         r.type_filling = GetFillingMode();
         OrderSend(r, res);
      } else {
         double curP = OrderGetDouble(ORDER_PRICE_OPEN);
         if(MathAbs(curP - np) > pt * 0.5) {
            MqlTradeRequest r = {}; MqlTradeResult res = {};
            r.action = TRADE_ACTION_MODIFY;
            r.order = pendT; r.price = np;
            OrderSend(r, res);
         }
      }
   } else if(pendT == 0) {
      double price = isBuyPos
         ? NormalizeDouble(SymbolInfoDouble(Symbol(), SYMBOL_BID) - RT_EntryDistance * pt, dg)
         : NormalizeDouble(SymbolInfoDouble(Symbol(), SYMBOL_ASK) + RT_EntryDistance * pt, dg);
      MqlTradeRequest r = {}; MqlTradeResult res = {};
      r.action = TRADE_ACTION_PENDING;
      r.symbol = Symbol(); r.volume = RT_LotSize;
      r.type = (ENUM_ORDER_TYPE)needed; r.price = price;
      r.magic = RT_MagicNumber;
      r.comment = TradeComment + " static";
      r.type_filling = GetFillingMode();
      OrderSend(r, res);
   }
   for(int i = OrdersTotal() - 1; i >= 0; i--) {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int ty = (int)OrderGetInteger(ORDER_TYPE);
      if(ty != ORDER_TYPE_BUY_STOP && ty != ORDER_TYPE_SELL_STOP) continue;
      bool keep = (isBuyPos && ty == ORDER_TYPE_SELL_STOP) || (!isBuyPos && ty == ORDER_TYPE_BUY_STOP);
      if(!keep) {
         MqlTradeRequest r = {}; MqlTradeResult res = {};
         r.action = TRADE_ACTION_REMOVE;
         r.order = t;
         OrderSend(r, res);
      }
   }
}

bool IsTradingHours() {
   if(!RT_UseTimeFilter) return true;
   MqlDateTime tm; TimeCurrent(tm);
   return (tm.hour >= RT_StartHour && tm.hour < RT_EndHour);
}

bool CheckDrawdown() {
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double dd = (bal > 0) ? (bal - eq) / bal * 100 : 0;
   return dd >= RT_MaxDrawdownPercent;
}

void CloseOlderPositionIfBothExist() {
   int bc = CountOpenPositions(true), sc = CountOpenPositions(false);
   if(bc <= 0 || sc <= 0) return;
   ulong oldT = 0; datetime oldTime = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--) {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      datetime ot = (datetime)PositionGetInteger(POSITION_TIME);
      if(oldT == 0 || ot < oldTime) { oldT = t; oldTime = ot; }
   }
   if(oldT > 0) {
      bool isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double price = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      MqlTradeRequest r = {}; MqlTradeResult res = {};
      r.action = TRADE_ACTION_DEAL;
      r.symbol = Symbol();
      r.volume = PositionGetDouble(POSITION_VOLUME);
      r.type = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      r.price = price; r.position = oldT;
      r.magic = RT_MagicNumber;
      r.type_filling = GetFillingMode();
      OrderSend(r, res);
   }
}

void CheckDailyReset() {
   datetime today = iTime(Symbol(), PERIOD_D1, 0);
   if(today != CurrentDay) {
      CurrentDay = today;
      StartingBalance = AccountInfoDouble(ACCOUNT_BALANCE);
   }
}

void CheckRemoteCommands() {
   if(TimeCurrent() - LastCommandCheck < 2) return;
   LastCommandCheck = TimeCurrent();

   bool paramsChanged = false;

   if(GlobalVariableCheck("NovaV2_NumberOfOrders")) {
      int v = (int)GlobalVariableGet("NovaV2_NumberOfOrders");
      if(v > 0 && v != RT_NumberOfOrders) { RT_NumberOfOrders = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_NumberOfOrders");
   }
   if(GlobalVariableCheck("NovaV2_EntryDistance")) {
      int v = (int)GlobalVariableGet("NovaV2_EntryDistance");
      if(v > 0 && v != RT_EntryDistance) { RT_EntryDistance = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_EntryDistance");
   }
   if(GlobalVariableCheck("NovaV2_StepDistance")) {
      int v = (int)GlobalVariableGet("NovaV2_StepDistance");
      if(v > 0 && v != RT_StepDistance) { RT_StepDistance = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_StepDistance");
   }
   if(GlobalVariableCheck("NovaV2_LotSize")) {
      double v = GlobalVariableGet("NovaV2_LotSize");
      if(v > 0 && MathAbs(v - RT_LotSize) > 0.0001) { RT_LotSize = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_LotSize");
   }
   if(GlobalVariableCheck("NovaV2_TrailingStopPoints")) {
      int v = (int)GlobalVariableGet("NovaV2_TrailingStopPoints");
      if(v > 0 && v != RT_TrailingStopPoints) { RT_TrailingStopPoints = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_TrailingStopPoints");
   }
   if(GlobalVariableCheck("NovaV2_TrailingPendingDistance")) {
      int v = (int)GlobalVariableGet("NovaV2_TrailingPendingDistance");
      if(v > 0 && v != RT_TrailingPendingDistance) { RT_TrailingPendingDistance = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_TrailingPendingDistance");
   }
   if(GlobalVariableCheck("NovaV2_TrailingTriggerProfitPoints")) {
      int v = (int)GlobalVariableGet("NovaV2_TrailingTriggerProfitPoints");
      if(v != RT_TrailingTriggerProfitPoints) { RT_TrailingTriggerProfitPoints = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_TrailingTriggerProfitPoints");
   }
   if(GlobalVariableCheck("NovaV2_MagicNumber")) {
      int v = (int)GlobalVariableGet("NovaV2_MagicNumber");
      if(v > 0 && v != RT_MagicNumber) { RT_MagicNumber = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_MagicNumber");
   }
   if(GlobalVariableCheck("NovaV2_MaxDailyLoss")) {
      double v = GlobalVariableGet("NovaV2_MaxDailyLoss");
      if(MathAbs(v - RT_MaxDailyLoss) > 0.001) { RT_MaxDailyLoss = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_MaxDailyLoss");
   }
   if(GlobalVariableCheck("NovaV2_MaxDrawdownPercent")) {
      double v = GlobalVariableGet("NovaV2_MaxDrawdownPercent");
      if(v > 0 && MathAbs(v - RT_MaxDrawdownPercent) > 0.001) { RT_MaxDrawdownPercent = v; paramsChanged = true; }
      GlobalVariableDel("NovaV2_MaxDrawdownPercent");
   }

   if(paramsChanged)
      Print("📊 Params updated: orders=", RT_NumberOfOrders, " lot=", RT_LotSize,
            " entry=", RT_EntryDistance, " step=", RT_StepDistance,
            " trail=", RT_TrailingStopPoints, " trailPend=", RT_TrailingPendingDistance);

   if(GlobalVariableCheck("NovaV2_CloseAll") && (int)GlobalVariableGet("NovaV2_CloseAll") == 1) {
      CancelAllPendingOrders();
      CloseAllPositions(true);
      CloseAllPositions(false);
      TradingEnabled = false;
      GlobalVariableDel("NovaV2_CloseAll");
      Print("📡 NOVA V2: CLOSE ALL executed");
   }

   if(GlobalVariableCheck("NovaV2_Enable")) {
      int v = (int)GlobalVariableGet("NovaV2_Enable");
      bool wasEnabled = TradingEnabled;
      TradingEnabled = (v == 1);
      GlobalVariableDel("NovaV2_Enable");
      if(TradingEnabled && !wasEnabled) {
         CancelAllPendingOrders();
         if(CountAllOpenPositions() == 0) PlaceBothPendingOrders();
      }
      Print("📡 NOVA V2 enabled: ", TradingEnabled ? "YES" : "NO",
            " | lot=", RT_LotSize, " entry=", RT_EntryDistance,
            " | trail=", RT_TrailingStopPoints, " trailPend=", RT_TrailingPendingDistance);
   }

   if(paramsChanged && TradingEnabled && CountAllOpenPositions() == 0 && CountPendingOrders() > 0) {
      CancelAllPendingOrders();
      PlaceBothPendingOrders();
      Print("🔄 Grid refreshed with new params");
   }
}

void UpdateDisplay() {
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double pr = eq - bal;
   double dd = (bal > 0) ? (bal - eq) / bal * 100 : 0;
   string s = "";
   s += "╔══════════════════════════════════╗\n";
   s += "║  Nova Version II v2.15           ║\n";
   s += "║  " + (TradingEnabled ? "● ACTIVE" : "⛔ STOPPED") + "                      ║\n";
   s += "╠══════════════════════════════════╣\n";
   s += "║ Lot: " + DoubleToString(RT_LotSize, 2) + "  Entry: " + IntegerToString(RT_EntryDistance) + "p\n";
   s += "║ Orders: " + IntegerToString(RT_NumberOfOrders) + "  Trail: " + IntegerToString(RT_TrailingStopPoints) + "p\n";
   s += "║ Buy: " + IntegerToString(CountOpenPositions(true)) + "  Sell: " + IntegerToString(CountOpenPositions(false)) + "  Pend: " + IntegerToString(CountPendingOrders()) + "\n";
   s += "║ Bal:  $" + DoubleToString(bal, 2) + "\n";
   s += "║ Eq:   $" + DoubleToString(eq, 2) + "\n";
   s += "║ P&L:  $" + DoubleToString(pr, 2) + "\n";
   s += "║ DD:   " + DoubleToString(dd, 1) + "%\n";
   s += "╚══════════════════════════════════╝";
   Comment(s);
}

int OnInit() {
   RT_NumberOfOrders = NumberOfOrders;
   RT_EntryDistance = EntryDistance;
   RT_StepDistance = StepDistance;
   RT_LotSize = LotSize;
   RT_TrailingStopPoints = TrailingStopPoints;
   RT_TrailingPendingDistance = TrailingPendingDistance;
   RT_TrailingTriggerProfitPoints = TrailingTriggerProfitPoints;
   RT_MagicNumber = MagicNumber;
   RT_StartupDelaySeconds = StartupDelaySeconds;
   RT_UseTimeFilter = UseTimeFilter;
   RT_StartHour = StartHour;
   RT_EndHour = EndHour;
   RT_MaxDailyLoss = MaxDailyLoss;
   RT_MaxDrawdownPercent = MaxDrawdownPercent;

   StartingBalance = AccountInfoDouble(ACCOUNT_BALANCE);
   CurrentDay = iTime(Symbol(), PERIOD_D1, 0);
   StartupTime = TimeCurrent();

   Print("╔══════════════════════════════════╗");
   Print("║ Nova Version II v2.15 STARTED    ║");
   Print("║ Trailing SL hardening applied    ║");
   Print("╚══════════════════════════════════╝");
   Print("─── RUNTIME VALUES ───");
   Print("  RT_TrailingStopPoints      = ", RT_TrailingStopPoints);
   Print("  RT_TrailingPendingDistance = ", RT_TrailingPendingDistance);
   Print("  RT_MagicNumber             = ", RT_MagicNumber);
   Print("  RT_LotSize                 = ", RT_LotSize);
   Print("  RT_EntryDistance           = ", RT_EntryDistance);
   Print("──────────────────────");
   Print("  Waiting for remote Enable (NovaV2_Enable=1)...");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason) {
   Comment("");
   Print("Nova V2 stopped. Reason: ", reason);
}

void OnTick() {
   CheckRemoteCommands();
   ManageTrailingStops();

   if(!TradingEnabled) { UpdateDisplay(); return; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)) { Comment("⚠ AutoTrading off"); return; }

   if(RT_StartupDelaySeconds > 0) {
      int el = (int)(TimeCurrent() - StartupTime);
      if(el < RT_StartupDelaySeconds) { Comment("⏳ Waiting..."); return; }
   }

   CheckDailyReset();
   if(!IsTradingHours()) { UpdateDisplay(); return; }
   if(CheckDrawdown()) { TradingEnabled = false; Comment("⚠ Max DD"); return; }

   CloseOlderPositionIfBothExist();

   int cb = CountOpenPositions(true), cs = CountOpenPositions(false);
   if(prevBuyCount != -1) {
      if(prevBuyCount > 0 && cb == 0 && cs == 0) PlaceTrailingPendingForDirection(true);
      if(prevSellCount > 0 && cs == 0 && cb == 0) PlaceTrailingPendingForDirection(false);
   }
   prevBuyCount = cb;
   prevSellCount = cs;

   ManageTrailingPending();
   CheckAndStartNewCycle();
   UpdateDisplay();
}
//+------------------------------------------------------------------+
