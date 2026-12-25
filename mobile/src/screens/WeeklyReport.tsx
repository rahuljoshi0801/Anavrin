import React from "react";
import { Alert, Text, TouchableOpacity, View } from "react-native";
import { File, Paths } from "expo-file-system";
import { printToFileAsync } from "expo-print";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { ReportDay } from "../types";
import { colors } from "../theme";

export function WeeklyReport({days}: {days: ReportDay[]}) {
  const week = days.slice(0, 7).reverse();
  const peak = Math.max(1,...week.map(d => d.calories));
  const logged = days.filter(d => d.mealCount);
  const average = logged.length ? Math.round(logged.reduce((n,d)=>n+d.calories,0)/logged.length) : null;
  async function share(pdf: boolean) {
    try {
      if (!await isAvailableAsync()) throw Error("Sharing unavailable on this device.");
      const rows = week.map(d => [d.date, d.mealCount, d.mealCount ? d.calories : "", d.steps ?? ""]);
      rows.unshift(["Day", "Meals", "Calories", "Steps"]);
      let file: File;
      if (pdf) {
        const html = "<html><body><h1>Anavrin · Weekly report</h1><table cellpadding='10'>" +
          rows.map(row => "<tr><td>" + row.join("</td><td>") + "</td></tr>").join("") +
          "</table><p>Blank values indicate missing data.</p></body></html>";
        file = new File((await printToFileAsync({html})).uri);
      } else {
        file = new File(Paths.cache, "Anavrin-" + days[0].date + ".csv");
        file.create({overwrite:true});
        file.write(rows.map(row => row.join(",")).join("\r\n"));
      }
      await shareAsync(file.uri, {mimeType: pdf ? "application/pdf" : "text/csv"});
    } catch (error) {
      Alert.alert("Could not share report", String(error));
    }
  }
  return <View style={{gap:12}}>
    <Text style={{color:colors.indigo,fontWeight:"700"}}>Last 7 days · kcal</Text>
    <View style={{flexDirection:"row", alignItems:"flex-end"}}>
      {week.map(d => <View key={d.date} style={{flex:1,alignItems:"center",gap:4}}>
        <Text adjustsFontSizeToFit numberOfLines={1} style={{fontSize:11}}>{d.mealCount ? d.calories : "—"}</Text>
        <View style={{height:Math.max(2,d.calories/peak*80),width:"65%",borderRadius:5,
          backgroundColor:d.mealCount ? colors.sunset : colors.border}}/>
        <Text style={{fontSize:10}}>{d.date.slice(5)}</Text>
      </View>)}
    </View>
    <Text selectable style={{color:colors.muted}}>{average === null ? "No meals logged in the last 30 days."
      : "30-day average · " + average + " kcal across " + logged.length + " days with meals."}</Text>
    <View style={{flexDirection:"row", gap:24}}>
      {["PDF","CSV"].map(format => <TouchableOpacity key={format} accessibilityRole="button"
        onPress={() => share(format === "PDF")}>
        <Text style={{paddingVertical:12, color:colors.mintText, fontWeight:"700"}}>Share {format}</Text>
      </TouchableOpacity>)}
    </View>
  </View>;
}
