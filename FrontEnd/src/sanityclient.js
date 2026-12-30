// Read-only Sanity GraphQL client for blog posts and resources.
//
// No token: the dataset is public, and anything in this file is shipped to
// every visitor's browser. Never add a Sanity token here; anything that
// needs one belongs on the backend.
import { ApolloClient, InMemoryCache, HttpLink } from "@apollo/client";

const projectId = process.env.REACT_APP_SANITY_PROJECT_ID;
const dataset = process.env.REACT_APP_SANITY_DATASET;

const endpoint = `https://${projectId}.api.sanity.io/v1/graphql/${dataset}/default`;
const httpLink = new HttpLink({ uri: endpoint });

export const sanityGraphQLClient = new ApolloClient({
  link: httpLink,
  cache: new InMemoryCache(),
});
