import { useEffect,useState } from 'react';
import { ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { DarkTheme,DefaultTheme,Stack,ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { Leaf } from 'lucide-react-native';
import { useApp, reloadSettings, refreshTheme } from '@/src/store';

export default function RootLayout(){
  const {colors:c,dark,generation}=useApp();
  const [failure,setFailure]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let active=true;
    reloadSettings().catch(()=>{if(active)setFailure(true)});
    const timer=setInterval(refreshTheme,60000);
    const handle=AppState.addEventListener('change',value=>{if(value==='active')refreshTheme()});
    return ()=>{active=false;clearInterval(timer);handle.remove()};
  },[retry]);
  useEffect(()=>{
    void SystemUI.setBackgroundColorAsync(c.bg).catch(()=>{});
  },[c.bg]);
  const theme=dark?DarkTheme:DefaultTheme;
  return <ThemeProvider value={{...theme,colors:{...theme.colors,background:c.bg,card:c.card,text:c.text,primary:c.accent,border:c.border}}}>
    <StatusBar style={dark?'light':'dark'}/>
    {generation>0 ? <Stack screenOptions={{headerShown:false,contentStyle:{backgroundColor:c.bg}}}>
      <Stack.Screen name="(tabs)"/>
    </Stack> :
      <View style={{flex:1,backgroundColor:c.bg,alignItems:'center',justifyContent:'center',padding:36,gap:18}}>
        <Leaf size={48} color={c.accent}/>
        <Text style={{fontSize:27,color:c.text,fontWeight:'bold'}}>拾叶阅读</Text>
        {failure?<><Text style={{color:c.muted,lineHeight:24}}>无法打开本机书库。请检查可用空间和应用版本，已有数据会保留。</Text>
          <Pressable accessibilityRole="button" style={{padding:15}} onPress={()=>{setFailure(false);setRetry(n=>n+1)}}>
            <Text style={{color:c.accent,fontSize:16}}>重新打开</Text></Pressable></>:<ActivityIndicator color={c.accent}/>}
      </View>}
  </ThemeProvider>
}
