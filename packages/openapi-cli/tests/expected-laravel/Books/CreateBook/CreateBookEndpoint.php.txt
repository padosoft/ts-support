<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\CreateBook;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Definition\IdempotencyMode;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class CreateBookEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.create',
            method: 'POST',
            path: '/books',
            handler: CreateBookHandler::class,
            input: CreateBookInput::class,
            agent: Agent::write('Add the book {/body/title} to the library'),
            scopes: ['books:write'],
            bodySchema: 'books.create.body.json',
            bodyRequired: true,
            responses: [201 => 'Book.json'],
            proposalSchema: 'Proposal.json',
            idempotency: IdempotencyMode::Required,
            serverRules: ['isbn_checksum' => 'isbnChecksum'],
        );
    }
}
