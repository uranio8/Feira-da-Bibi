import React from "react";
import { Route, Switch } from "wouter";
import { AdminDashboard } from "@/pages/AdminDashboard";
import { PublicCatalogPage } from "@/pages/PublicCatalogPage";

export default function App() {
  return (
    <Switch>
      <Route path="/cardapio" component={PublicCatalogPage} />
      <Route path="/pedir" component={PublicCatalogPage} />
      <Route path="/" component={AdminDashboard} />
      <Route>
        <AdminDashboard />
      </Route>
    </Switch>
  );
}
