//+------------------------------------------------------------------+
//|                                          NovaVersionII.mq5       |
//|                              Remote-controlled grid EA           |
//|                              No account lock — VPS ready         |
//+------------------------------------------------------------------+
#property copyright "Nova Version II Remote"
#property version   "2.11"
#property strict

input bool   RemoteControlEnabled = true;
input string BackendBaseURL = "https://mt5-bridge-swhc.onrender.com/v1";
input string UserApiKey = "";
input int    PollIntervalSeconds = 5;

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

int    RT_NumberOfOrders, RT_EntryDistance, RT_StepDistance;
double RT_LotSize;
int    RT_TrailingStopPoints, RT_TrailingPendingDistance, RT_TrailingTriggerProfitPoints;
int    RT_MagicNumber, RT_StartupDelaySeconds;
bool   RT_UseTimeFilter;
int    RT_StartHour, RT_EndHour;
double RT_MaxDailyLoss, RT_MaxDrawdownPercent;

bool     TradingEnabled = false;
datetime LastPollTime = 0;
string   LastCommand = "INIT";
datetime CurrentDay = 0;
datetime StartupTime = 0;
double   DailyLoss = 0;
double   StartingBalance = 0;
double   DailyStartingBalance = 0;
int      prevBuyCount = -1;
int      prevSellCount = -1;

string GetErrorDescription(int e)
{
   switch(e)
   {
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
      default: return "Error " + IntegerToString(e);
   }
}

int GetFillingMode()
{
   int fm = (int)SymbolInfoInteger(Symbol(), SYMBOL_FILLING_MODE);
   if((fm & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC) return ORDER_FILLING_IOC;
   if((fm & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK) return ORDER_FILLING_FOK;
   return ORDER_FILLING_RETURN;
}

int CountOpenPositions(bool isBuy)
{
   int c = 0;
   for(int i = PositionsTotal()-1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(PositionSelectByTicket(t))
      {
         if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
         if(((PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY)) == isBuy) c++;
      }
   }
   return c;
}
int CountAllOpenPositions() { return CountOpenPositions(true) + CountOpenPositions(false); }

int CountPendingOrders()
{
   int c = 0;
   for(int i = OrdersTotal()-1; i >= 0; i--)
   {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int ty = (int)OrderGetInteger(ORDER_TYPE);
      if(ty == ORDER_TYPE_BUY_STOP || ty == ORDER_TYPE_SELL_STOP) c++;
   }
   return c;
}

void CloseAllPositions(bool isBuy)
{
   for(int i = PositionsTotal()-1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      if(((PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY)) != isBuy) continue;
      double price = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      MqlTradeRequest r = {};
      MqlTradeResult res = {};
      r.action = TRADE_ACTION_DEAL;
      r.symbol = Symbol();
      r.volume = PositionGetDouble(POSITION_VOLUME);
      r.type = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      r.price = price;
      r.position = t;
      r.deviation = 50;
      r.magic = RT_MagicNumber;
      r.type_filling = GetFillingMode();
      OrderSend(r, res);
   }
}

void CancelAllPendingOrders()
{
   for(int i = OrdersTotal()-1; i >= 0; i--)
   {
      ulong t = OrderGetTicket(i);
      if(!OrderSelect(t)) continue;
      if(OrderGetInteger(ORDER_MAGIC) != RT_MagicNumber) continue;
      int ty = (int)OrderGetInteger(ORDER_TYPE);
      if(ty != ORDER_TYPE_BUY_STOP && ty != ORDER_TYPE_SELL_STOP) continue;
      MqlTradeRequest r = {};
      MqlTradeResult res = {};
      r.action = TRADE_ACTION_REMOVE;
      r.order = t;
      OrderSend(r, res);
   }
}

void PlaceBothPendingOrders()
{
   if(CountPendingOrders() > 0) return;
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   double bid = SymbolInfoDouble(Symbol(), SYMBOL_BID);
   double ask = SymbolInfoDouble(Symbol(), SYMBOL_ASK);
   long sl = SymbolInfoInteger(Symbol(), SYMBOL_TRADE_STOPS_LEVEL);
   double minD = sl * pt;
   for(int i = 0; i < RT_NumberOfOrders; i++)
   {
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
      OrderSend(rs, rrs);
      MqlTradeRequest rb = {}; MqlTradeResult rrb = {};
      rb.action = TRADE_ACTION_PENDING;
      rb.symbol = Symbol(); rb.volume = RT_LotSize;
      rb.type = ORDER_TYPE_BUY_STOP; rb.price = bp;
      rb.magic = RT_MagicNumber; rb.comment = TradeComment + " Buy";
      rb.type_filling = GetFillingMode();
      OrderSend(rb, rrb);
   }
}

void ManageTrailingStops()
{
   double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
   int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
   for(int i = PositionsTotal()-1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      bool isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double cSL = PositionGetDouble(POSITION_SL);
      double cp = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      double pp = isBuy ? (cp - open) / pt : (open - cp) / pt;
      if(pp > RT_TrailingStopPoints)
      {
         double nSL = isBuy ? cp - RT_TrailingStopPoints * pt : cp + RT_TrailingStopPoints * pt;
         nSL = NormalizeDouble(nSL, dg);
         if((isBuy && nSL > cSL) || (!isBuy && nSL < cSL) || cSL == 0)
         {
            MqlTradeRequest r = {}; MqlTradeResult res = {};
            r.action = TRADE_ACTION_SLTP;
            r.position = t;
            r.sl = nSL;
            r.tp = PositionGetDouble(POSITION_TP);
            OrderSend(r, res);
         }
      }
   }
}

void CloseOlderPositionIfBothExist()
{
   int bc = CountOpenPositions(true), sc = CountOpenPositions(false);
   if(bc <= 0 || sc <= 0) return;
   ulong oldT = 0; datetime oldTime = 0;
   for(int i = PositionsTotal()-1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != RT_MagicNumber) continue;
      datetime ot = (datetime)PositionGetInteger(POSITION_TIME);
      if(oldT == 0 || ot < oldTime) { oldT = t; oldTime = ot; }
   }
   if(oldT > 0)
   {
      bool isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double price = isBuy ? SymbolInfoDouble(Symbol(), SYMBOL_BID) : SymbolInfoDouble(Symbol(), SYMBOL_ASK);
      MqlTradeRequest r = {}; MqlTradeResult res = {};
      r.action = TRADE_ACTION_DEAL;
      r.symbol = Symbol();
      r.volume = PositionGetDouble(POSITION_VOLUME);
      r.type = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      r.price = price;
      r.position = oldT;
      r.magic = RT_MagicNumber;
      r.type_filling = GetFillingMode();
      OrderSend(r, res);
   }
}

void CheckDailyReset()
{
   datetime today = iTime(Symbol(), PERIOD_D1, 0);
   if(today != CurrentDay)
   {
      CurrentDay = today;
      DailyLoss = 0;
      DailyStartingBalance = AccountInfoDouble(ACCOUNT_BALANCE);
   }
}

bool IsTradingHours()
{
   if(!RT_UseTimeFilter) return true;
   MqlDateTime tm; TimeCurrent(tm);
   return (tm.hour >= RT_StartHour && tm.hour < RT_EndHour);
}

bool CheckDrawdown()
{
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double dd = (bal > 0) ? (bal - eq) / bal * 100 : 0;
   return dd >= RT_MaxDrawdownPercent;
}

string GetJsonString(string j, string k)
{
   string s = "\"" + k + "\":\"";
   int p = StringFind(j, s);
   if(p < 0) return "";
   p += StringLen(s);
   int e = StringFind(j, "\"", p);
   return e < 0 ? "" : StringSubstr(j, p, e - p);
}
double GetJsonNumber(string j, string k)
{
   string s = "\"" + k + "\":";
   int p = StringFind(j, s);
   if(p < 0) return 0.0;
   p += StringLen(s);
   int len = StringLen(j), e = p;
   while(e < len)
   {
      ushort ch = StringGetCharacter(j, e);
      if((ch >= '0' && ch <= '9') || ch == '.' || ch == '-' || ch == '+') e++; else break;
   }
   return StringToDouble(StringSubstr(j, p, e - p));
}
string GetJsonObject(string j, string k)
{
   string s = "\"" + k + "\":{";
   int p = StringFind(j, s);
   if(p < 0) return "";
   p += StringLen(s) - 1;
   int st = p, d = 0, len = StringLen(j);
   for(int i = p; i < len; i++)
   {
      ushort ch = StringGetCharacter(j, i);
      if(ch == '{') d++;
      else if(ch == '}') { d--; if(d == 0) return StringSubstr(j, st, i - st + 1); }
   }
   return "";
}

string BuildStatusJson()
{
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double pr = eq - bal;
   double dd = (bal > 0) ? (bal - eq) / bal * 100 : 0;
   string s = "{";
   s += "\"tradingEnabled\":" + (TradingEnabled ? "true" : "false") + ",";
   s += "\"openBuy\":" + IntegerToString(CountOpenPositions(true)) + ",";
   s += "\"openSell\":" + IntegerToString(CountOpenPositions(false)) + ",";
   s += "\"pending\":" + IntegerToString(CountPendingOrders()) + ",";
   s += "\"balance\":" + DoubleToString(bal, 2) + ",";
   s += "\"equity\":" + DoubleToString(eq, 2) + ",";
   s += "\"profit\":" + DoubleToString(pr, 2) + ",";
   s += "\"drawdown\":" + DoubleToString(dd, 2) + ",";
   s += "\"lastCommand\":\"" + LastCommand + "\"}";
   return s;
}

void ApplyRemoteParams(string p)
{
   int v; double d;
   v = (int)GetJsonNumber(p, "numberOfOrders");          if(v > 0) RT_NumberOfOrders = v;
   v = (int)GetJsonNumber(p, "entryDistance");           if(v > 0) RT_EntryDistance = v;
   v = (int)GetJsonNumber(p, "stepDistance");            if(v > 0) RT_StepDistance = v;
   d = GetJsonNumber(p, "lotSize");                      if(d > 0) RT_LotSize = d;
   v = (int)GetJsonNumber(p, "trailingStopPoints");      if(v > 0) RT_TrailingStopPoints = v;
   v = (int)GetJsonNumber(p, "trailingPendingDistance"); if(v > 0) RT_TrailingPendingDistance = v;
   v = (int)GetJsonNumber(p, "trailingTriggerProfitPoints"); RT_TrailingTriggerProfitPoints = v;
   v = (int)GetJsonNumber(p, "magicNumber");             if(v > 0) RT_MagicNumber = v;
   d = GetJsonNumber(p, "maxDailyLoss");                 RT_MaxDailyLoss = d;
   d = GetJsonNumber(p, "maxDrawdownPercent");           if(d > 0) RT_MaxDrawdownPercent = d;
}

void ProcessCommandResponse(string j)
{
   string cmd = GetJsonString(j, "command");
   if(cmd == "" || cmd == "NONE") return;
   string p = GetJsonObject(j, "params");
   if(cmd == "START")
   {
      if(p != "") ApplyRemoteParams(p);
      TradingEnabled = true;
      if(CountPendingOrders() == 0 && CountAllOpenPositions() == 0) PlaceBothPendingOrders();
      LastCommand = "START";
      Print("📥 Remote: START");
   }
   else if(cmd == "STOP")
   {
      TradingEnabled = false;
      LastCommand = "STOP";
      Print("📥 Remote: STOP");
   }
   else if(cmd == "CLOSE_ALL")
   {
      CancelAllPendingOrders();
      CloseAllPositions(true);
      CloseAllPositions(false);
      TradingEnabled = false;
      LastCommand = "CLOSE_ALL";
      Print("📥 Remote: CLOSE_ALL");
   }
   else if(cmd == "UPDATE_PARAMS")
   {
      if(p != "") ApplyRemoteParams(p);
      LastCommand = "UPDATE_PARAMS";
   }
   else if(cmd == "RESTART")
   {
      CancelAllPendingOrders();
      CloseAllPositions(true);
      CloseAllPositions(false);
      if(p != "") ApplyRemoteParams(p);
      TradingEnabled = true;
      PlaceBothPendingOrders();
      LastCommand = "RESTART";
      Print("📥 Remote: RESTART");
   }
}

void PollBackend()
{
   long account = AccountInfoInteger(ACCOUNT_LOGIN);
   string status = BuildStatusJson();
   StringReplace(status, " ", "%20");
   string url = BackendBaseURL + "/nova/poll?account=" + IntegerToString(account) + "&apiKey=" + UserApiKey + "&status=" + status;
   char post[], result[];
   string headers;
   ResetLastError();
   int res = WebRequest("GET", url, "Content-Type: application/json\r\n", 5000, post, result, headers);
   if(res == 200)
   {
      string body = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
      ProcessCommandResponse(body);
   }
   else if(res == -1)
   {
      int err = GetLastError();
      static int lastErr = 0;
      if(err != lastErr)
      {
         if(err == 4060) Print("⚠ WebRequest blocked — add ", BackendBaseURL, " to MT5 allowed URLs (Tools→Options→Expert Advisors)");
         else Print("⚠ Poll err: ", err);
         lastErr = err;
      }
   }
}

void UpdateDisplay()
{
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double pr = eq - bal;
   double dd = (bal > 0) ? (bal - eq) / bal * 100 : 0;
   string s = "";
   s += "╔════════════════════════════════════════╗\n";
   s += "║   Nova Version II — Remote Edition      ║\n";
   s += "╠════════════════════════════════════════╣\n";
   s += "║ Trading:  " + (TradingEnabled ? "ACTIVE ✅" : "STOPPED ⛔") + "\n";
   s += "║ Remote:   " + (RemoteControlEnabled ? "ON 🌐" : "OFF") + "\n";
   s += "║ Last cmd: " + LastCommand + "\n";
   s += "╠════════════════════════════════════════╣\n";
   s += "║ Buy:  " + IntegerToString(CountOpenPositions(true)) + "  Sell: " + IntegerToString(CountOpenPositions(false)) + "\n";
   s += "║ Pending: " + IntegerToString(CountPendingOrders()) + "\n";
   s += "╠════════════════════════════════════════╣\n";
   s += "║ Balance: " + DoubleToString(bal, 2) + "\n";
   s += "║ Equity:  " + DoubleToString(eq, 2) + "\n";
   s += "║ Profit:  " + DoubleToString(pr, 2) + "\n";
   s += "║ DD:      " + DoubleToString(dd, 1) + "%\n";
   s += "╚════════════════════════════════════════╝";
   Comment(s);
}

int OnInit()
{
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
   DailyStartingBalance = StartingBalance;
   CurrentDay = iTime(Symbol(), PERIOD_D1, 0);
   StartupTime = TimeCurrent();
   EventSetTimer(1);
   if(RemoteControlEnabled && UserApiKey != "")
      Print("🌐 Remote polling every ", PollIntervalSeconds, "s → ", BackendBaseURL);
   else if(RemoteControlEnabled && UserApiKey == "")
      Print("⚠ RemoteControlEnabled but UserApiKey is empty");
   if(TradingEnabled)
      PlaceBothPendingOrders();
   Print("✅ Nova Version II started. Account: ", AccountInfoInteger(ACCOUNT_LOGIN));
   return INIT_SUCCEEDED;
}

void OnTimer()
{
   if(!RemoteControlEnabled) return;
   if(TimeCurrent() - LastPollTime < PollIntervalSeconds) return;
   LastPollTime = TimeCurrent();
   PollBackend();
}

void OnTick()
{
   if(!TradingEnabled) { UpdateDisplay(); return; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)) { Comment("⚠ AutoTrading off"); return; }
   if(RT_StartupDelaySeconds > 0)
   {
      int el = (int)(TimeCurrent() - StartupTime);
      if(el < RT_StartupDelaySeconds) { Comment("⏳ Waiting ", RT_StartupDelaySeconds - el, "s..."); return; }
   }
   CheckDailyReset();
   if(!IsTradingHours()) { UpdateDisplay(); return; }
   if(CheckDrawdown()) { TradingEnabled = false; Comment("⚠ Max DD reached"); return; }
   CloseOlderPositionIfBothExist();
   int cb = CountOpenPositions(true);
   int cs = CountOpenPositions(false);
   if(prevBuyCount != -1)
   {
      double pt = SymbolInfoDouble(Symbol(), SYMBOL_POINT);
      int dg = (int)SymbolInfoInteger(Symbol(), SYMBOL_DIGITS);
      if(prevBuyCount > 0 && cb == 0 && cs == 0)
      {
         double pr = NormalizeDouble(SymbolInfoDouble(Symbol(), SYMBOL_ASK) + RT_TrailingPendingDistance * pt, dg);
         MqlTradeRequest r = {}; MqlTradeResult res = {};
         r.action = TRADE_ACTION_PENDING; r.symbol = Symbol(); r.volume = RT_LotSize;
         r.type = ORDER_TYPE_BUY_STOP; r.price = pr; r.magic = RT_MagicNumber;
         r.comment = TradeComment + " re-entry"; r.type_filling = GetFillingMode();
         OrderSend(r, res);
      }
      if(prevSellCount > 0 && cs == 0 && cb == 0)
      {
         double pr = NormalizeDouble(SymbolInfoDouble(Symbol(), SYMBOL_BID) - RT_TrailingPendingDistance * pt, dg);
         MqlTradeRequest r = {}; MqlTradeResult res = {};
         r.action = TRADE_ACTION_PENDING; r.symbol = Symbol(); r.volume = RT_LotSize;
         r.type = ORDER_TYPE_SELL_STOP; r.price = pr; r.magic = RT_MagicNumber;
         r.comment = TradeComment + " re-entry"; r.type_filling = GetFillingMode();
         OrderSend(r, res);
      }
   }
   prevBuyCount = cb;
   prevSellCount = cs;
   ManageTrailingStops();
   if(CountPendingOrders() == 0 && CountAllOpenPositions() == 0) PlaceBothPendingOrders();
   UpdateDisplay();
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   Comment("");
   Print("Nova stopped. Reason: ", reason);
}
