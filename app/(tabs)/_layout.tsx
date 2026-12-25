import { Tabs } from 'expo-router/js-tabs';
import { BookOpen, Compass, UserRound } from 'lucide-react-native';
import { View } from 'react-native';
import { useApp } from '@/src/store';

const screens = [
  {name:'index',title:'推荐',Icon:BookOpen},
  {name:'explore',title:'逛一逛',Icon:Compass},
  {name:'me',title:'我的',Icon:UserRound},
];
export default function TabsLayout(){
  const {colors:c}=useApp();
  return <Tabs backBehavior="initialRoute" screenOptions={{
    headerShown:false,tabBarHideOnKeyboard:true,tabBarActiveTintColor:c.accent,tabBarInactiveTintColor:c.muted,
    tabBarStyle:{backgroundColor:c.card,borderTopColor:c.border},
    tabBarLabelStyle:{fontSize:12,fontWeight:'500'},
  }}>
    {screens.map(({name,title,Icon})=><Tabs.Screen key={name} name={name} options={{title,
      tabBarIcon:({color,focused})=><View style={{backgroundColor:focused?c.tint:'transparent',borderRadius:18,paddingHorizontal:17,paddingVertical:4}}>
        <Icon color={color} size={21} strokeWidth={focused?2.1:1.7}/></View>}}/>)}
  </Tabs>;
}
