//+------------------------------------------------------------------+
//|                                       Nova Version III           |
//|  Elite Bot v2 trading logic + Nova v2 remote control layer       |
//|  - Buy Stop/Sell Stop initial grid                               |
//|  - Buy Limit/Sell Limit averaging during loss                    |
//|  - Opposite Stop trailing when in profit                         |
//|  - Max N positions per direction (default 5)                     |
//|  - Close-all on trailing SL trigger when floating > 0            |
//|  - Remote control via GlobalVariables (NovaV3_*)                 |
//+------------------------------------------------------------------+
#property copyright "PipTrader AI"
#property version   "3.00"
#property strict

//+------------------------------------------------------------------+
//| INPUT PARAMETERS                                                 |
//+------------------------------------------------------------------+
input int    NumberOfOrders             = 1;      // Initial pending orders per side
input int    EntryDistance              = 50;     // Distance for first pending order (points)
input int    StepDistance               = 25;     // Spacing for multi-order initial grid
input double LotSize                    = 0.01;   // Fixed lot size
input int    TrailingStopPoints         = 20;     // Trailing SL distance (points)
input int    TrailingPendingDistance    = 50;     // Distance for trailing pending/limit (points)
input int    TrailingTriggerProfitPoints= 0;      // Extra profit threshold for trailing (0=always)
input int    MaxPositionsPerDirection   = 5;      // Max positions per direction
input int    MagicNumber                = 7049;
input string TradeComment               = "Nova Version III";
input int    StartupDelaySeconds        = 0;
input bool   UseTimeFilter              = false;
input int    StartHour                  = 8;
input int    EndHour                    = 20;
input double MaxDailyLoss               = 0.0;
input double MaxDrawdownPercent         = 25.0;

//+------------------------------------------------------------------+
//| RUNTIME COPIES (overridable via NovaV3_* commands)               |
//+------------------------------------------------------------------+
int    RT_NumberOfOrders;
int    RT_EntryDistance;
int    RT_StepDistance;
double RT_LotSize;
int    RT_TrailingStopPoints;
int    RT_TrailingPendingDistance;
int    RT_TrailingTriggerProfitPoints;
int    RT_MaxPositionsPerDirection;
int    RT_MagicNumber;
int    RT_StartupDelaySeconds;
bool   RT_UseTimeFilter;
int    RT_StartHour;
int    RT_EndHour;
double RT_MaxDailyLoss;
double RT_MaxDrawdownPercent;

//+------------------------------------------------------------------+
//| GLOBALS                                                          |
//+------------------------------------------------------------------+
bool     TradingEnabled       = false;
datetime LastCommandCheck     = 0;
datetime CurrentDay           = 0;
datetime StartupTime          = 0;
double   DailyLoss            = 0;
double   StartingBalance      = 0;
double   DailyStartingBalance = 0;

int      lastTotalPositions   = -1;
double   lastTotalFloating    = 0;

//+------------------------------------------------------------------+
//| Error description                                                |
//+------------------------------------------------------------------+
string GetErrorDescription(int errorCode)
{
   switch(errorCode)
   {
      case 10004: return "Trade timeout";
      case 10006: return "Invalid price";
      case 10007: return "Invalid stops";
      case 10008: return "Invalid trade volume";
      case 10009: return "Market closed";
      case 10010: return "Trade disabled";
      case 10011: return "Not enough money";
      case 10012: return "Price changed";
      case 10013: return "Off quotes";
      case 10014: return "Broker busy";
      case 10015: return "Requote";
      case 10016: return "Invalid order";
      case 10017: return "Wrong lots";
      case 10018: return "Order filling wrong";
      case 10027: return "AutoTrading disabled";
      case 10029: return "Order canceled";
      default:    return "Error " + IntegerToString(errorCode);
   }
}

//+------------------------------------------------------------------+
//| Filling mode supported by symbol                                 |
//+------------------------------------------------------------------+
int GetFillingMode()
{
   int filling = (int)SymbolInfoInteger(Symbol(), SYMBOL_FILLING_MODE);
   if((filling & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC) return ORDER_FILLING_IOC;
   if((filling & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK) return ORDER_FILLING_FOK;
   return ORDER_FILLING_RETURN;
}

//+------------------------------------------------------------------+
//| Position counters                                                |
//+------------------------------------------------------------------+
int CountOpenPositions(bool isBuy)
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      bool posIsBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(posIsBuy == isBuy) count++;
   }
   return count;
}

int CountAllOpenPositions()
{
   return CountOpenPositions(true) + CountOpenPositions(false);
}

//+------------------------------------------------------------------+
//| Floating P&L                                                     |
//+------------------------------------------------------------------+
double GetTotalProfit(bool isBuy)
{
   double total = 0.0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      bool posIsBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(posIsBuy != isBuy) continue;
      total += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   }
   return total;
}

double GetTotalFloatingProfit()
{
   return GetTotalProfit(true) + GetTotalProfit(false);
}

//+------------------------------------------------------------------+
//| Pending order counters                                           |
//+------------------------------------------------------------------+
int CountPendingOrders()
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(!OrderSelect(ticket)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int type = (int)OrderGetInteger(ORDER_TYPE);
      if(type == ORDER_TYPE_BUY_STOP  || type == ORDER_TYPE_SELL_STOP ||
         type == ORDER_TYPE_BUY_LIMIT || type == ORDER_TYPE_SELL_LIMIT)
         count++;
   }
   return count;
}

int CountPendingOrdersOfType(int orderType)
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(!OrderSelect(ticket)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      if((int)OrderGetInteger(ORDER_TYPE) != orderType) continue;
      count++;
   }
   return count;
}

ulong FindPendingOrderOfType(int orderType)
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(!OrderSelect(ticket)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      if((int)OrderGetInteger(ORDER_TYPE) != orderType) continue;
      return ticket;
   }
   return 0;
}

//+------------------------------------------------------------------+
//| Cancel helpers                                                   |
//+------------------------------------------------------------------+
void CancelAllPendingOrders()
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(!OrderSelect(ticket)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int type = (int)OrderGetInteger(ORDER_TYPE);
      if(type != ORDER_TYPE_BUY_STOP  && type != ORDER_TYPE_SELL_STOP &&
         type != ORDER_TYPE_BUY_LIMIT && type != ORDER_TYPE_SELL_LIMIT)
         continue;

      MqlTradeRequest req = {};
      MqlTradeResult  res = {};
      req.action = TRADE_ACTION_REMOVE;
      req.order  = ticket;
      if(!OrderSend(req, res))
         Print("Cancel fail #", ticket, " err: ", GetErrorDescription(res.retcode));
   }
}

void CancelPendingOrdersOfType(int orderType)
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(!OrderSelect(ticket)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      if((int)OrderGetInteger(ORDER_TYPE) != orderType) continue;

      MqlTradeRequest req = {};
      MqlTradeResult  res = {};
      req.action = TRADE_ACTION_REMOVE;
      req.order  = ticket;
      if(!OrderSend(req, res))
         Print("Cancel fail #", ticket, " err: ", GetErrorDescription(res.retcode));
   }
}

//+------------------------------------------------------------------+
//| Close helpers                                                    |
//+------------------------------------------------------------------+
void CloseAllPositions(bool isBuy)
{
   int closed = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      bool posIsBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(posIsBuy != isBuy) continue;

      double price = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID)
                           : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      MqlTradeRequest req = {};
      MqlTradeResult  res = {};
      req.action       = TRADE_ACTION_DEAL;
      req.symbol       = Symbol();
      req.volume       = PositionGetDouble(POSITION_VOLUME);
      req.type         = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      req.price        = price;
      req.position     = ticket;
      req.deviation    = 50;
      req.magic        = RT_MagicNumber;
      req.type_filling = GetFillingMode();
      if(OrderSend(req, res)) closed++;
      else Print("Close fail #", ticket, " err: ", GetErrorDescription(res.retcode));
   }
   if(closed > 0)
      Print("Closed ", closed, " ", (isBuy ? "BUY" : "SELL"), " positions.");
}

//+------------------------------------------------------------------+
//| Place pending order                                              |
//+------------------------------------------------------------------+
bool PlacePending(ENUM_ORDER_TYPE type, double price, string suffix)
{
   MqlTradeRequest req = {};
   MqlTradeResult  res = {};
   req.action       = TRADE_ACTION_PENDING;
   req.symbol       = Symbol();
   req.volume       = RT_LotSize;
   req.type         = type;
   req.price        = price;
   req.deviation    = 50;
   req.magic        = RT_MagicNumber;
   req.comment      = TradeComment + " " + suffix;
   req.type_filling = GetFillingMode();
   if(OrderSend(req, res))
   {
      Print("Placed ", suffix, " #", res.order, " @ ", price);
      return true;
   }
   Print("Failed ", suffix, " err: ", GetErrorDescription(res.retcode));
   return false;
}

void ModifyPendingPrice(ulong ticket, double newPrice)
{
   if(!OrderSelect(ticket)) return;
   MqlTradeRequest req = {};
   MqlTradeResult  res = {};
   req.action = TRADE_ACTION_MODIFY;
   req.order  = ticket;
   req.price  = newPrice;
   if(!OrderSend(req, res))
      Print("Modify fail #", ticket, " err: ", GetErrorDescription(res.retcode));
}

//+------------------------------------------------------------------+
//| Initial grid                                                     |
//+------------------------------------------------------------------+
void PlaceBothPendingOrders()
{
   if(CountPendingOrders() > 0) return;

   double Point = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int    digits = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   double bid   = SymbolInfoDouble(Symbol(), SYMBOL_BID);
   double ask   = SymbolInfoDouble(Symbol(), SYMBOL_ASK);
   long   stopsLevel = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minDist = stopsLevel * Point;

   int n = MathMax(1, RT_NumberOfOrders);
   for(int i = 0; i < n; i++)
   {
      int dist = RT_EntryDistance + i * RT_StepDistance;

      double sellPrice = NormalizeDouble(bid - dist * Point, digits);
      if(bid - sellPrice < minDist) sellPrice = NormalizeDouble(bid - minDist, digits);
      PlacePending(ORDER_TYPE_SELL_STOP, sellPrice, "Sell Stop");

      double buyPrice = NormalizeDouble(ask + dist * Point, digits);
      if(buyPrice - ask < minDist) buyPrice = NormalizeDouble(ask + minDist, digits);
      PlacePending(ORDER_TYPE_BUY_STOP, buyPrice, "Buy Stop");
   }
}

//+------------------------------------------------------------------+
//| Reset cycle                                                      |
//+------------------------------------------------------------------+
void ResetToInitial()
{
   CloseAllPositions(true);
   CloseAllPositions(false);
   CancelAllPendingOrders();
   PlaceBothPendingOrders();
}

//+------------------------------------------------------------------+
//| Handle both sides open                                           |
//+------------------------------------------------------------------+
void HandleBothSides()
{
   double buyProfit  = GetTotalProfit(true);
   double sellProfit = GetTotalProfit(false);

   if(buyProfit > sellProfit)
   {
      Print("Both sides open - closing profitable BUY, keeping SELL");
      CloseAllPositions(true);
      CancelPendingOrdersOfType(ORDER_TYPE_BUY_STOP);
      CancelPendingOrdersOfType(ORDER_TYPE_BUY_LIMIT);
   }
   else
   {
      Print("Both sides open - closing profitable SELL, keeping BUY");
      CloseAllPositions(false);
      CancelPendingOrdersOfType(ORDER_TYPE_SELL_STOP);
      CancelPendingOrdersOfType(ORDER_TYPE_SELL_LIMIT);
   }
}

//+------------------------------------------------------------------+
//| Single-side state machine                                        |
//+------------------------------------------------------------------+
void ManageSingleSide(bool isBuy)
{
   double Point  = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int    digits = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   long   stopsLevel = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minDist = stopsLevel * Point;

   double bid = SymbolInfoDouble(Symbol(), SYMBOL_BID);
   double ask = SymbolInfoDouble(Symbol(), SYMBOL_ASK);

   double totalProfit = GetTotalProfit(isBuy);
   int    posCount    = CountOpenPositions(isBuy);

   int sameStopType   = isBuy ? ORDER_TYPE_BUY_STOP  : ORDER_TYPE_SELL_STOP;
   int sameLimitType  = isBuy ? ORDER_TYPE_BUY_LIMIT : ORDER_TYPE_SELL_LIMIT;
   int oppStopType    = isBuy ? ORDER_TYPE_SELL_STOP : ORDER_TYPE_BUY_STOP;
   int oppLimitType   = isBuy ? ORDER_TYPE_SELL_LIMIT: ORDER_TYPE_BUY_LIMIT;

   // ---- LOSS state ----
   if(totalProfit <= 0.0)
   {
      CancelPendingOrdersOfType(oppStopType);
      CancelPendingOrdersOfType(oppLimitType);
      CancelPendingOrdersOfType(sameStopType);

      if(posCount >= RT_MaxPositionsPerDirection)
      {
         CancelPendingOrdersOfType(sameLimitType);
         return;
      }

      double limitPrice;
      if(isBuy)
      {
         limitPrice = NormalizeDouble(ask - RT_TrailingPendingDistance * Point, digits);
         if(ask - limitPrice < minDist) limitPrice = NormalizeDouble(ask - minDist, digits);
      }
      else
      {
         limitPrice = NormalizeDouble(bid + RT_TrailingPendingDistance * Point, digits);
         if(limitPrice - bid < minDist) limitPrice = NormalizeDouble(bid + minDist, digits);
      }

      ulong existing = FindPendingOrderOfType(sameLimitType);
      if(existing == 0)
      {
         PlacePending((ENUM_ORDER_TYPE)sameLimitType, limitPrice,
                      isBuy ? "Buy Limit (avg)" : "Sell Limit (avg)");
      }
      else
      {
         if(OrderSelect(existing))
         {
            double cur = OrderGetDouble(ORDER_PRICE_OPEN);
            if(MathAbs(cur - limitPrice) > Point * 0.5)
               ModifyPendingPrice(existing, limitPrice);
         }
      }
      return;
   }

   // ---- PROFIT state ----
   CancelPendingOrdersOfType(sameLimitType);
   CancelPendingOrdersOfType(sameStopType);
   CancelPendingOrdersOfType(oppLimitType);

   double stopPrice;
   if(isBuy)
   {
      stopPrice = NormalizeDouble(bid - RT_TrailingPendingDistance * Point, digits);
      if(bid - stopPrice < minDist) stopPrice = NormalizeDouble(bid - minDist, digits);
   }
   else
   {
      stopPrice = NormalizeDouble(ask + RT_TrailingPendingDistance * Point, digits);
      if(stopPrice - ask < minDist) stopPrice = NormalizeDouble(ask + minDist, digits);
   }

   ulong existing = FindPendingOrderOfType(oppStopType);
   if(existing == 0)
   {
      PlacePending((ENUM_ORDER_TYPE)oppStopType, stopPrice,
                   isBuy ? "Sell Stop (trail)" : "Buy Stop (trail)");
   }
   else
   {
      if(OrderSelect(existing))
      {
         double cur = OrderGetDouble(ORDER_PRICE_OPEN);
         if(MathAbs(cur - stopPrice) > Point * 0.5)
            ModifyPendingPrice(existing, stopPrice);
      }
   }
}

//+------------------------------------------------------------------+
//| Trailing SL management                                           |
//+------------------------------------------------------------------+
void ManageTrailingStops()
{
   double Point  = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int    digits = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;

      bool   isBuy     = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double currentSL = PositionGetDouble(POSITION_SL);
      double curPrice  = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID)
                               : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      double profitPips = isBuy ? (curPrice - openPrice) / Point
                                : (openPrice - curPrice) / Point;

      if(profitPips > RT_TrailingStopPoints)
      {
         double newSL = isBuy ? curPrice - RT_TrailingStopPoints * Point
                              : curPrice + RT_TrailingStopPoints * Point;
         newSL = NormalizeDouble(newSL, digits);

         bool needUpdate = (currentSL == 0) ||
                           (isBuy  && newSL > currentSL) ||
                           (!isBuy && newSL < currentSL);
         if(!needUpdate) continue;

         MqlTradeRequest req = {};
         MqlTradeResult  res = {};
         req.action   = TRADE_ACTION_SLTP;
         req.position = ticket;
         req.sl       = newSL;
         req.tp       = PositionGetDouble(POSITION_TP);
         if(!OrderSend(req, res))
            Print("Trail SL fail #", ticket, " err: ", GetErrorDescription(res.retcode));
      }
   }
}

//+------------------------------------------------------------------+
//| Daily reset                                                      |
//+------------------------------------------------------------------+
void CheckDailyReset()
{
   datetime today = iTime(Symbol(), PERIOD_D1, 0);
   if(today != CurrentDay)
   {
      CurrentDay = today;
      DailyLoss  = 0;
      DailyStartingBalance = AccountInfoDouble(ACCOUNT_BALANCE);
      Print("New day - reset daily loss");
   }
}

//+------------------------------------------------------------------+
//| Trading hours filter                                             |
//+------------------------------------------------------------------+
bool IsTradingHours()
{
   if(!RT_UseTimeFilter) return true;
   MqlDateTime tm;
   TimeCurrent(tm);
   return (tm.hour >= RT_StartHour && tm.hour < RT_EndHour);
}

//+------------------------------------------------------------------+
//| Drawdown check                                                   |
//+------------------------------------------------------------------+
bool CheckDrawdown()
{
   double eq  = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double dd  = (bal > 0) ? (bal - eq) / bal * 100.0 : 0.0;
   if(dd >= RT_MaxDrawdownPercent)
   {
      Print("Max drawdown reached: ", DoubleToString(dd, 2), "%");
      return true;
   }
   return false;
}

//+------------------------------------------------------------------+
//| REMOTE COMMAND LAYER (Nova v2 pattern)                           |
//| Params processed FIRST, then Enable/CloseAll, then refresh grid. |
//+------------------------------------------------------------------+
void CheckRemoteCommands()
{
   if(TimeCurrent() - LastCommandCheck < 2) return;
   LastCommandCheck = TimeCurrent();

   bool paramsChanged = false;

   // -- Param updates --
   if(GlobalVariableCheck("NovaV3_NumberOfOrders")) {
      int v = (int)GlobalVariableGet("NovaV3_NumberOfOrders");
      if(v > 0 && v != RT_NumberOfOrders) { RT_NumberOfOrders = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_NumberOfOrders");
   }
   if(GlobalVariableCheck("NovaV3_EntryDistance")) {
      int v = (int)GlobalVariableGet("NovaV3_EntryDistance");
      if(v > 0 && v != RT_EntryDistance) { RT_EntryDistance = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_EntryDistance");
   }
   if(GlobalVariableCheck("NovaV3_StepDistance")) {
      int v = (int)GlobalVariableGet("NovaV3_StepDistance");
      if(v > 0 && v != RT_StepDistance) { RT_StepDistance = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_StepDistance");
   }
   if(GlobalVariableCheck("NovaV3_LotSize")) {
      double v = GlobalVariableGet("NovaV3_LotSize");
      if(v > 0 && MathAbs(v - RT_LotSize) > 0.0001) { RT_LotSize = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_LotSize");
   }
   if(GlobalVariableCheck("NovaV3_TrailingStopPoints")) {
      int v = (int)GlobalVariableGet("NovaV3_TrailingStopPoints");
      if(v > 0 && v != RT_TrailingStopPoints) { RT_TrailingStopPoints = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_TrailingStopPoints");
   }
   if(GlobalVariableCheck("NovaV3_TrailingPendingDistance")) {
      int v = (int)GlobalVariableGet("NovaV3_TrailingPendingDistance");
      if(v > 0 && v != RT_TrailingPendingDistance) { RT_TrailingPendingDistance = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_TrailingPendingDistance");
   }
   if(GlobalVariableCheck("NovaV3_TrailingTriggerProfitPoints")) {
      int v = (int)GlobalVariableGet("NovaV3_TrailingTriggerProfitPoints");
      if(v != RT_TrailingTriggerProfitPoints) { RT_TrailingTriggerProfitPoints = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_TrailingTriggerProfitPoints");
   }
   if(GlobalVariableCheck("NovaV3_MaxPositionsPerDirection")) {
      int v = (int)GlobalVariableGet("NovaV3_MaxPositionsPerDirection");
      if(v > 0 && v != RT_MaxPositionsPerDirection) { RT_MaxPositionsPerDirection = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_MaxPositionsPerDirection");
   }
   if(GlobalVariableCheck("NovaV3_MagicNumber")) {
      int v = (int)GlobalVariableGet("NovaV3_MagicNumber");
      if(v > 0 && v != RT_MagicNumber) { RT_MagicNumber = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_MagicNumber");
   }
   if(GlobalVariableCheck("NovaV3_MaxDailyLoss")) {
      double v = GlobalVariableGet("NovaV3_MaxDailyLoss");
      if(MathAbs(v - RT_MaxDailyLoss) > 0.001) { RT_MaxDailyLoss = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_MaxDailyLoss");
   }
   if(GlobalVariableCheck("NovaV3_MaxDrawdownPercent")) {
      double v = GlobalVariableGet("NovaV3_MaxDrawdownPercent");
      if(v > 0 && MathAbs(v - RT_MaxDrawdownPercent) > 0.001) { RT_MaxDrawdownPercent = v; paramsChanged = true; }
      GlobalVariableDel("NovaV3_MaxDrawdownPercent");
   }

   if(paramsChanged)
      Print("Params updated: orders=", RT_NumberOfOrders, " lot=", RT_LotSize,
            " entry=", RT_EntryDistance, " step=", RT_StepDistance);

   // -- CloseAll --
   if(GlobalVariableCheck("NovaV3_CloseAll") && (int)GlobalVariableGet("NovaV3_CloseAll") == 1) {
      CancelAllPendingOrders();
      CloseAllPositions(true);
      CloseAllPositions(false);
      TradingEnabled = false;
      lastTotalPositions = -1;
      lastTotalFloating  = 0;
      GlobalVariableDel("NovaV3_CloseAll");
      Print("NOVA V3: CLOSE ALL executed");
   }

   // -- Enable/Disable (AFTER params) --
   if(GlobalVariableCheck("NovaV3_Enable")) {
      int v = (int)GlobalVariableGet("NovaV3_Enable");
      bool wasEnabled = TradingEnabled;
      TradingEnabled = (v == 1);
      GlobalVariableDel("NovaV3_Enable");

      if(TradingEnabled && !wasEnabled) {
         CancelAllPendingOrders();
         if(CountAllOpenPositions() == 0)
            PlaceBothPendingOrders();
         lastTotalPositions = -1;
         lastTotalFloating  = 0;
      }
      Print("NOVA V3 enabled: ", TradingEnabled ? "YES" : "NO",
            " | lot=", RT_LotSize, " entry=", RT_EntryDistance);
   }

   // -- Grid refresh on param change while flat --
   if(paramsChanged && TradingEnabled && CountAllOpenPositions() == 0 && CountPendingOrders() > 0) {
      CancelAllPendingOrders();
      PlaceBothPendingOrders();
      Print("Grid refreshed with new params");
   }
}

//+------------------------------------------------------------------+
//| On-chart display                                                 |
//+------------------------------------------------------------------+
void UpdateDisplay()
{
   double eq  = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double profit = eq - bal;
   double dd  = (bal > 0) ? (bal - eq) / bal * 100.0 : 0.0;

   int openBuy  = CountOpenPositions(true);
   int openSell = CountOpenPositions(false);
   int pending  = CountPendingOrders();

   string s = "";
   s += "╔══════════════════════════════════╗\n";
   s += "║   Nova Version III v3.00         ║\n";
   s += "║  " + (TradingEnabled ? "● ACTIVE" : "⛔ STOPPED") + "                      ║\n";
   s += "╠══════════════════════════════════╣\n";
   s += "║ Lot: " + DoubleToString(RT_LotSize, 2) + "  Entry: " + IntegerToString(RT_EntryDistance) + "p\n";
   s += "║ Orders: " + IntegerToString(RT_NumberOfOrders) + "  Trail: " + IntegerToString(RT_TrailingStopPoints) + "p\n";
   s += "║ MaxPos: " + IntegerToString(RT_MaxPositionsPerDirection) + " per side\n";
   s += "║ Buy: " + IntegerToString(openBuy) + "  Sell: " + IntegerToString(openSell) + "  Pend: " + IntegerToString(pending) + "\n";
   s += "║ Bal:  $" + DoubleToString(bal, 2) + "\n";
   s += "║ Eq:   $" + DoubleToString(eq, 2) + "\n";
   s += "║ P&L:  $" + DoubleToString(profit, 2) + "\n";
   s += "║ DD:   " + DoubleToString(dd, 1) + "%\n";
   s += "╚══════════════════════════════════╝";
   Comment(s);
}

//+------------------------------------------------------------------+
//| INIT                                                             |
//+------------------------------------------------------------------+
int OnInit()
{
   // ---- copy inputs to runtime ----
   RT_NumberOfOrders              = NumberOfOrders;
   RT_EntryDistance               = EntryDistance;
   RT_StepDistance                = StepDistance;
   RT_LotSize                     = LotSize;
   RT_TrailingStopPoints          = TrailingStopPoints;
   RT_TrailingPendingDistance     = TrailingPendingDistance;
   RT_TrailingTriggerProfitPoints = TrailingTriggerProfitPoints;
   RT_MaxPositionsPerDirection    = MaxPositionsPerDirection;
   RT_MagicNumber                 = MagicNumber;
   RT_StartupDelaySeconds         = StartupDelaySeconds;
   RT_UseTimeFilter               = UseTimeFilter;
   RT_StartHour                   = StartHour;
   RT_EndHour                     = EndHour;
   RT_MaxDailyLoss                = MaxDailyLoss;
   RT_MaxDrawdownPercent          = MaxDrawdownPercent;

   StartingBalance      = AccountInfoDouble(ACCOUNT_BALANCE);
   DailyStartingBalance = StartingBalance;
   CurrentDay           = iTime(Symbol(), PERIOD_D1, 0);
   StartupTime          = TimeCurrent();
   lastTotalPositions   = -1;
   lastTotalFloating    = 0;

   Print("╔══════════════════════════════════════════════════╗");
   Print("║        Nova Version III v3.00 STARTED            ║");
   Print("║  Elite Bot v2 logic + Nova v2 remote control     ║");
   Print("║  Waiting for remote Enable (NovaV3_Enable=1)...  ║");
   Print("╚══════════════════════════════════════════════════╝");

   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
//| DEINIT                                                           |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
{
   double finalPL = AccountInfoDouble(ACCOUNT_EQUITY) - StartingBalance;
   Print("Nova V3 final P&L: $", DoubleToString(finalPL, 2));
   Comment("");
}

//+------------------------------------------------------------------+
//| ON TICK                                                          |
//+------------------------------------------------------------------+
void OnTick()
{
   // ---- remote commands always processed ----
   CheckRemoteCommands();

   // ---- trailing SL always runs (protects open positions even when disabled) ----
   ManageTrailingStops();

   if(!TradingEnabled)
   {
      UpdateDisplay();
      return;
   }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
   {
      Comment("⚠ AutoTrading disabled");
      return;
   }
   if(RT_StartupDelaySeconds > 0)
   {
      int elapsed = (int)(TimeCurrent() - StartupTime);
      if(elapsed < RT_StartupDelaySeconds)
      {
         Comment("⏳ Startup delay...");
         return;
      }
   }

   CheckDailyReset();

   if(!IsTradingHours()) { UpdateDisplay(); return; }

   if(RT_MaxDailyLoss > 0 && DailyLoss >= RT_MaxDailyLoss)
   {
      TradingEnabled = false;
      Comment("⚠ Daily loss limit reached");
      return;
   }
   if(CheckDrawdown())
   {
      TradingEnabled = false;
      Comment("⚠ Max drawdown reached");
      return;
   }

   int    buyPos    = CountOpenPositions(true);
   int    sellPos   = CountOpenPositions(false);
   int    curTotal  = buyPos + sellPos;
   double curFloat  = GetTotalFloatingProfit();

   // ---- Step 1: handle both-sides coexistence ----
   if(buyPos > 0 && sellPos > 0)
   {
      HandleBothSides();
      lastTotalPositions = CountAllOpenPositions();
      lastTotalFloating  = GetTotalFloatingProfit();
      UpdateDisplay();
      return;
   }

   // ---- Step 2: SL-exit detection while floating was positive ----
   if(lastTotalPositions > curTotal && lastTotalPositions > 0 && lastTotalFloating > 0.0)
   {
      Print("⚡ Trailing SL exit while floating > 0 - closing ALL and starting new cycle");
      ResetToInitial();
      lastTotalPositions = CountAllOpenPositions();
      lastTotalFloating  = GetTotalFloatingProfit();
      UpdateDisplay();
      return;
   }

   lastTotalPositions = curTotal;
   lastTotalFloating  = curFloat;

   // ---- Step 3: flat state - ensure both stops ----
   if(curTotal == 0)
   {
      int pending = CountPendingOrders();
      if(pending != 2 * RT_NumberOfOrders)
      {
         CancelAllPendingOrders();
         PlaceBothPendingOrders();
      }
      UpdateDisplay();
      return;
   }

   // ---- Step 4: single-side management ----
   if(buyPos > 0) ManageSingleSide(true);
   else           ManageSingleSide(false);

   UpdateDisplay();
}
